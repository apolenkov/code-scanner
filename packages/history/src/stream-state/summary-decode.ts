// The single decoder of scans.summary_json. Persisted JSON is untrusted:
// every consumer (UI read model, report export, usage merge) reads the
// summary through here, so one field has one validity rule everywhere.

import type {
  PiCoverageCounts,
  PiCoverageSummary,
  PiReviewProvenance,
  ScanTimings,
  ScanUsage,
} from "@codescan/core";
import { isRecord, parsePiReviewProvenance } from "@codescan/core";

export interface DecodedScanSummary {
  readonly cachePermissionsWarning?: boolean;
  readonly usage?: ScanUsage;
  readonly timings?: ScanTimings;
  readonly pi?: {
    readonly piCoverage?: PiCoverageSummary;
    /** null = Pi explicitly disabled; undefined = absent or malformed. */
    readonly piProvenance?: PiReviewProvenance | null;
  };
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

const decodeCounts = (value: Record<string, unknown>): PiCoverageCounts | undefined => {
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

const validThreshold = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

const coverageFor = (
  value: Record<string, unknown>,
  counts: PiCoverageCounts,
): PiCoverageSummary | undefined => {
  const { mode, threshold } = value;
  if (mode === "full") {
    return threshold === undefined ? { mode, ...counts } : undefined;
  }
  return mode === "triage" && validThreshold(threshold)
    ? { mode, threshold, ...counts }
    : undefined;
};

const decodeCoverage = (value: unknown): PiCoverageSummary | undefined => {
  if (!isRecord(value)) return undefined;
  const counts = decodeCounts(value);
  if (counts === undefined) return undefined;
  return coverageFor(value, counts);
};

const decodePi = (value: unknown): DecodedScanSummary["pi"] => {
  if (!isRecord(value)) return undefined;
  const piCoverage = decodeCoverage(value.piCoverage);
  const piProvenance =
    value.piProvenance === null ? null : parsePiReviewProvenance(value.piProvenance);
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
  return {
    ...(typeof raw.cachePermissionsWarning === "boolean"
      ? { cachePermissionsWarning: raw.cachePermissionsWarning }
      : {}),
    ...(usage === undefined ? {} : { usage }),
    ...(timings === undefined ? {} : { timings }),
    ...(pi === undefined ? {} : { pi }),
  };
};
