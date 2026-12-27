import { type Finding } from "../../domain/finding/finding.js";
import { stableFindingId } from "../../domain/finding/finding.js";
import type { DetectorId } from "../../domain/finding/finding-kind.js";
import { isValidRawFinding, normalizeFinding } from "../fusion-mask/fusion.service.js";
import type {
  Detector,
  DetectorResult,
  ScanDiagnostic,
  StoredDetectorResult,
} from "../ports/detector.port.js";
import type { DetectorOutcome } from "../scan-result/scan-aggregation.js";
import type { DedupeGroup, ScanConfig } from "../scan-result/scan-types.js";
import { GENERIC_DIAGNOSTIC_CODE, GENERIC_ERROR_CODE, safeCode } from "./safe-diagnostic-codes.js";

const FILE_LEVEL_LINE = 0;

/** `{key: value}` when defined, else `{}` — an optional field carried
 * onto a result without persisting explicit-undefined. */
export const field = <V>(key: string, value: V | undefined): Record<string, V> =>
  value === undefined ? {} : { [key]: value };

export const sanitizeDiagnostics = (
  diagnostics: readonly ScanDiagnostic[] | undefined,
): readonly ScanDiagnostic[] =>
  (diagnostics ?? []).map((entry) => {
    const code = safeCode(entry.code, GENERIC_DIAGNOSTIC_CODE);
    return { code, message: code };
  });

export const reattribute = (
  finding: Finding,
  group: DedupeGroup,
  detectorId: DetectorId,
): Finding => ({
  ...finding,
  paths: group.paths,
  id: stableFindingId(
    group.canonical.path,
    finding.kind,
    finding.span?.startLine ?? FILE_LEVEL_LINE,
    detectorId,
  ),
});

export interface NormalizeAllInput {
  readonly raw: unknown;
  readonly detector: Detector;
  readonly group: DedupeGroup;
  readonly config: ScanConfig;
}

export const normalizeAll = (
  input: NormalizeAllInput,
): {
  readonly findings: readonly Finding[];
  readonly diagnostics: readonly ScanDiagnostic[];
  readonly invalidCount: number;
} => {
  const { raw, detector, group, config } = input;
  const isArray = Array.isArray(raw);
  const values: readonly unknown[] = isArray ? raw : [];
  const findings = values.filter(isValidRawFinding).map((finding) =>
    normalizeFinding(finding, {
      path: group.canonical.path,
      detector: detector.id,
      reveal: config.reveal,
      ...(config.maskEdge === undefined ? {} : { maskEdge: config.maskEdge }),
    }),
  );
  const dropped = isArray ? values.length - findings.length : 1;
  return {
    findings,
    invalidCount: dropped,
    diagnostics: dropped === 0 ? [] : [{ code: "finding-invalid", message: "finding-invalid" }],
  };
};

export const storedOutcome = (
  stored: StoredDetectorResult,
  group: DedupeGroup,
  detector: Detector,
): DetectorOutcome => ({
  findings: stored.findings.map((finding) => reattribute(finding, group, detector.id)),
  diagnostics: sanitizeDiagnostics(
    stored.diagnosticCodes?.map((code) => ({ code, message: code })),
  ),
  usage: undefined,
  called: false,
  status: "checked",
  ...field("piReviews", stored.piReviews),
  ...field("piReviewProvenance", stored.piReviewProvenance),
});

export const failedOutcome = (
  result: DetectorResult & { readonly status: "skipped" | "error" },
): DetectorOutcome => {
  if (result.status === "skipped") {
    const reason = safeCode(result.reason, GENERIC_DIAGNOSTIC_CODE);
    return {
      findings: [],
      diagnostics: [...sanitizeDiagnostics(result.diagnostics), { code: reason, message: reason }],
      usage: result.usage,
      called: true,
      status: "skipped",
    };
  }
  const code = safeCode(result.code, GENERIC_ERROR_CODE);
  return {
    findings: [],
    diagnostics: [{ code, message: code }, ...sanitizeDiagnostics(result.diagnostics)],
    usage: result.usage,
    called: true,
    status: "error",
  };
};

export interface NormalizedOutcomeInput {
  readonly result: DetectorResult & { readonly status: "ok" };
  readonly findings: readonly Finding[];
  readonly diagnostics: readonly ScanDiagnostic[];
  readonly status: "checked" | "skipped" | "error";
}

export const normalizedOutcome = (input: NormalizedOutcomeInput): DetectorOutcome => ({
  findings: input.findings,
  diagnostics: input.diagnostics,
  usage: input.result.usage,
  called: true,
  status: input.status,
});
