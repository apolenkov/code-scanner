// The single decoder of scans.summary_json. Persisted JSON is untrusted:
// every consumer (UI read model, report export, usage merge) reads the
// summary through here, so one field has one validity rule everywhere.

import type {
  PiCoverageCounts,
  PiCoverageSummary,
  PiGateStatus,
  PiGateStatusReason,
  PiGateSummary,
  PiGateUsage,
  PiReviewProvenance,
  ScanTimings,
  ScanUsage,
} from "@codescan/core";
import {
  isDetectorVersionSafe,
  isRecord,
  parsePiReviewProvenance,
} from "@codescan/core";

export interface DecodedScanSummary {
  readonly cachePermissionsWarning?: boolean;
  readonly usage?: ScanUsage;
  readonly timings?: ScanTimings;
  readonly pi?: {
    readonly piCoverage?: PiCoverageSummary;
    /** null = Pi explicitly disabled; undefined = absent or malformed. */
    readonly piProvenance?: PiReviewProvenance | null;
  };
  readonly piGate?: PiGateSummary;
}

const finiteNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const safeCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const decodeUsage = (value: unknown): ScanUsage | undefined => {
  if (!isRecord(value) || !isRecord(value.piTokens)) return undefined;
  const { input, output } = value.piTokens;
  const { piCalls, piAttempts } = value;
  // Counts of invocations and tokens are integers, like the PiCoverageCounts
  // decodeCounts validates with safeCount — one validity rule everywhere.
  if (!safeCount(input) || !safeCount(output) || !safeCount(piCalls)) {
    return undefined;
  }
  return {
    piTokens: { input, output },
    piCalls,
    // Summaries written before `piAttempts` had one attempt per call.
    piAttempts: safeCount(piAttempts) ? piAttempts : piCalls,
  };
};

const decodeTimings = (value: unknown): ScanTimings | undefined => {
  if (!isRecord(value)) return undefined;
  // Summaries written before ADR 0009 also carry `layaCallMs`; it is ignored.
  const { totalWallMs, piCallMs } = value;
  return finiteNonNegative(totalWallMs) && finiteNonNegative(piCallMs)
    ? { totalWallMs, piCallMs }
    : undefined;
};

const decodeCounts = (
  value: Record<string, unknown>,
): PiCoverageCounts | undefined => {
  const { eligible, selected, checked, notSelected } = value;
  const { errors, technicalSkipped, calls } = value;
  if (
    !safeCount(eligible) ||
    !safeCount(selected) ||
    !safeCount(checked) ||
    !safeCount(notSelected) ||
    !safeCount(errors) ||
    !safeCount(technicalSkipped) ||
    !safeCount(calls) ||
    eligible !== selected + notSelected ||
    selected !== checked + errors + technicalSkipped
  ) {
    return undefined;
  }
  return {
    eligible,
    selected,
    checked,
    notSelected,
    errors,
    technicalSkipped,
    calls,
  };
};

const decodeCoverage = (value: unknown): PiCoverageSummary | undefined => {
  if (!isRecord(value)) return undefined;
  const { mode, threshold } = value;
  const counts = decodeCounts(value);
  if (counts === undefined) return undefined;
  if (mode === "full") {
    return threshold === undefined ? { mode, ...counts } : undefined;
  }
  return mode === "triage" &&
    typeof threshold === "number" &&
    Number.isFinite(threshold) &&
    threshold >= 0 &&
    threshold <= 1
    ? { mode, threshold, ...counts }
    : undefined;
};

const PI_GATE_REASONS: ReadonlySet<string> = new Set<PiGateStatusReason>([
  "enabled",
  "no-address",
  "opt-out",
  "no-pi",
  "unpinned",
  "invalid-url",
  "probe-failed",
  "pin-mismatch",
  "pi-gate-disabled",
]);

const decodeGateStatus = (value: unknown): PiGateStatus | undefined => {
  if (!isRecord(value)) return undefined;
  const { enabled, reason, model, revision, threshold } = value;
  // Optional fields fail the whole status when malformed — a persisted
  // string with control bytes or a threshold outside [0, 1] is corrupt,
  // not merely absent (same rule as parsePiReviewProvenance).
  if (
    typeof enabled !== "boolean" ||
    typeof reason !== "string" ||
    !PI_GATE_REASONS.has(reason) ||
    (model !== undefined && !isDetectorVersionSafe(model)) ||
    (revision !== undefined && !isDetectorVersionSafe(revision)) ||
    (threshold !== undefined &&
      (typeof threshold !== "number" ||
        !Number.isFinite(threshold) ||
        threshold < 0 ||
        threshold > 1))
  ) {
    return undefined;
  }
  return {
    enabled,
    reason: reason as PiGateStatusReason,
    ...(model === undefined ? {} : { model }),
    ...(revision === undefined ? {} : { revision }),
    ...(threshold === undefined ? {} : { threshold }),
  };
};

const decodeGateUsage = (value: unknown): PiGateUsage | undefined => {
  if (!isRecord(value)) return undefined;
  const { calls, input, output } = value;
  return safeCount(calls) && safeCount(input) && safeCount(output)
    ? { calls, input, output }
    : undefined;
};

const decodePiGate = (value: unknown): PiGateSummary | undefined => {
  if (!isRecord(value)) return undefined;
  const status = decodeGateStatus(value.status);
  if (status === undefined) return undefined;
  const usage = decodeGateUsage(value.usage);
  return { status, ...(usage === undefined ? {} : { usage }) };
};

const decodePi = (value: unknown): DecodedScanSummary["pi"] => {
  if (!isRecord(value)) return undefined;
  const piCoverage = decodeCoverage(value.piCoverage);
  const piProvenance =
    value.piProvenance === null
      ? null
      : parsePiReviewProvenance(value.piProvenance);
  return {
    ...(piCoverage === undefined ? {} : { piCoverage }),
    ...(piProvenance === undefined ? {} : { piProvenance }),
  };
};

/** Never throws: malformed or missing parts are simply absent, and callers
 * decide whether absence is an error (export) or a gap (UI). */
export const decodeScanSummary = (raw: unknown): DecodedScanSummary => {
  if (!isRecord(raw)) return {};
  const usage = decodeUsage(raw.usage);
  const timings = decodeTimings(raw.timings);
  const pi = decodePi(raw.pi);
  const piGate = decodePiGate(raw.piGate);
  return {
    ...(typeof raw.cachePermissionsWarning === "boolean"
      ? { cachePermissionsWarning: raw.cachePermissionsWarning }
      : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(timings === undefined ? {} : { timings }),
    ...(pi === undefined ? {} : { pi }),
    ...(piGate === undefined ? {} : { piGate }),
  };
};
