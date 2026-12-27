// Adapter output → persisted outcome. Treat detector output as untrusted:
// safe codes, masked findings, and exceptions contained at this boundary.

import type { FileItem } from "../../domain/verdict/file-item.js";
import { canReusePiResult } from "../pi/pi-result-reuse.js";
import { cacheKeyFor } from "../ports/cache.port.js";
import type { Detector, DetectorResult, RawFindingInput } from "../ports/detector.port.js";
import { signalForStream } from "../scan-control/scan-stream-control.js";
import type { DetectorOutcome } from "../scan-result/scan-aggregation.js";
import type { DedupeGroup, ScanConfig, ScanDeps } from "../scan-result/scan-types.js";
import { elapsedMs, monotonicNow } from "../shared/scan-clock.js";
import {
  failedOutcome,
  field,
  normalizeAll,
  normalizedOutcome,
  reattribute,
  sanitizeDiagnostics,
  storedOutcome,
} from "./detector-outcome-shaping.js";

export { storedOutcome };

/** Everything one detector call on one group needs — a single object so
 * the same-typed neighbours cannot be swapped positionally. */
export interface DetectorCall {
  readonly detector: Detector;
  readonly group: DedupeGroup;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly item: FileItem | undefined;
}

const scanDetectorSafely = async ({
  detector,
  group,
  deps,
  item,
}: DetectorCall): Promise<DetectorResult> => {
  try {
    return await detector.scan({
      item: item ?? { ...group.canonical, text: "" },
      signal: signalForStream(deps, detector.id),
      ...(detector.dependsOnPaths === true ? { paths: group.paths } : {}),
      ...field("skippedReason", group.skippedReason),
    });
  } catch {
    return { status: "error", code: "detector-unhandled" };
  }
};

/** Port guard: a throwing adapter cannot kill the run or skip cache flush. */
const guardedScan = async (
  call: DetectorCall,
): Promise<{
  readonly result: DetectorResult;
  readonly callDurationMs: number;
}> => {
  const started = monotonicNow(call.deps);
  const result = await scanDetectorSafely(call);
  return {
    result,
    callDurationMs: elapsedMs(started, monotonicNow(call.deps)),
  };
};

const checkedOutcome = (
  result: Extract<DetectorResult, { readonly status: "ok" }>,
  evidence: FreshEvidence,
  options: { readonly key: string | undefined; readonly call: DetectorCall },
): DetectorOutcome => {
  const storedFindings = evidence.normalized.findings;
  if (options.key !== undefined) {
    options.call.deps.cache.set(options.key, {
      findings: storedFindings,
      diagnosticCodes: evidence.diagnostics.map((entry) => entry.code),
    });
  }
  return normalizedOutcome({
    result,
    findings: evidence.findings,
    diagnostics: evidence.diagnostics,
    status: "checked",
  });
};

/** The one masking path for adapter findings, successful or not. */
const maskFindings = (
  raw: readonly RawFindingInput[],
  { detector, group, config }: DetectorCall,
) => {
  const normalized = normalizeAll({ raw, detector, group, config });
  const findings = normalized.findings.map((finding) => reattribute(finding, group, detector.id));
  return { normalized, findings };
};

const prepareFreshEvidence = (
  result: Extract<DetectorResult, { readonly status: "ok" }>,
  call: DetectorCall,
) => {
  const { normalized, findings } = maskFindings(result.findings, call);
  const diagnostics = [...normalized.diagnostics, ...sanitizeDiagnostics(result.diagnostics)];
  return { normalized, findings, diagnostics };
};

type FreshEvidence = ReturnType<typeof prepareFreshEvidence>;

const invalidFindingOutcome = (
  result: Extract<DetectorResult, { readonly status: "ok" }>,
  evidence: FreshEvidence,
): DetectorOutcome =>
  normalizedOutcome({
    result,
    findings: evidence.findings,
    diagnostics: evidence.diagnostics,
    status: "error",
  });

/** An error that still carries findings: they are reported, the failure code
 * stays first, and nothing is cached. */
const errorOutcome = (
  result: Extract<DetectorResult, { readonly status: "error" }>,
  call: DetectorCall,
): DetectorOutcome => {
  const failed = failedOutcome(result);
  if (result.findings === undefined) return failed;
  const { normalized, findings } = maskFindings(result.findings, call);
  return {
    ...failed,
    findings,
    diagnostics: [...failed.diagnostics, ...normalized.diagnostics],
  };
};

/** Normalize a detector result into a stored/persisted outcome (cache write
 * included) — also used for results obtained by a shared batch call. */
export const freshOutcome = (
  result: DetectorResult,
  key: string | undefined,
  call: DetectorCall,
): DetectorOutcome => {
  if (result.status === "skipped") return failedOutcome(result);
  if (result.status === "error") return errorOutcome(result, call);
  const evidence = prepareFreshEvidence(result, call);
  if (evidence.normalized.invalidCount > 0) {
    return invalidFindingOutcome(result, evidence);
  }
  return checkedOutcome(result, evidence, { key, call });
};

/** Cache lookup and detector call for one stream on one group. */
export const scanWithCache = async (call: DetectorCall): Promise<DetectorOutcome> => {
  const { detector, group, config, deps } = call;
  const reusable = detector.id !== "pi" || canReusePiResult(detector.piReviewProvenance);
  const key =
    group.skippedReason === undefined && reusable
      ? cacheKeyFor(group.canonical.sha256, detector, config.configHash, group.paths)
      : undefined;
  const cached = key === undefined ? undefined : deps.cache.get(key);
  if (cached !== undefined) {
    return storedOutcome(
      { ...cached, diagnosticCodes: cached.diagnosticCodes ?? ["cache-warnings-unavailable"] },
      group,
      detector,
    );
  }
  const { result, callDurationMs } = await guardedScan(call);
  return { ...freshOutcome(result, key, call), callDurationMs };
};
