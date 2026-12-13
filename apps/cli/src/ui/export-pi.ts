import type { PiReportData, ScanTimings, ScanUsage } from "@codescan/core";
import { isRecord, piCoverageMatchesPaths } from "@codescan/core";
import type {
  ConsolidatedFileRow,
  DecodedScanSummary,
  ScanRecord,
} from "@codescan/history";
import { decodeScanSummary } from "@codescan/history";

import { ReportExportError } from "./export-db.js";

const invalid = (): ReportExportError =>
  new ReportExportError(
    "export-metadata-invalid",
    "export: validated PI report evidence is unavailable for this scan",
  );

export const piFileFields = (file: ConsolidatedFileRow) => ({
  ...(file.piStatus === undefined ? {} : { piStatus: file.piStatus }),
  ...(file.piReason === undefined ? {} : { piReason: file.piReason }),
  ...(file.piSelectionReason === undefined
    ? {}
    : { piSelectionReason: file.piSelectionReason }),
});

const enabled = (
  scan: ScanRecord,
  summary: Record<string, unknown>,
  files: readonly ConsolidatedFileRow[],
  findings: readonly { readonly piReviews?: readonly unknown[] }[],
  usage: ScanUsage,
): boolean => {
  const pi = isRecord(summary.pi) ? summary.pi : undefined;
  const coverage = isRecord(pi?.piCoverage) ? pi.piCoverage : undefined;
  return (
    scan.streams.includes("pi") ||
    scan.request?.streams.includes("pi") === true ||
    scan.request?.detectors.some((version) => version.startsWith("pi@")) ===
      true ||
    scan.request?.piReviewProvenance !== undefined ||
    (pi?.piProvenance !== undefined && pi.piProvenance !== null) ||
    [
      "eligible",
      "selected",
      "checked",
      "notSelected",
      "errors",
      "technicalSkipped",
      "calls",
    ].some((key) => typeof coverage?.[key] === "number" && coverage[key] > 0) ||
    files.some(
      (file) =>
        file.piSelectionReason !== undefined ||
        (file.piStatus !== undefined && file.piReason !== "pi-disabled") ||
        (file.piReason !== undefined && file.piReason !== "pi-disabled"),
    ) ||
    findings.some((finding) => finding.piReviews !== undefined) ||
    usage.piCalls > 0 ||
    usage.piTokens.input > 0 ||
    usage.piTokens.output > 0
  );
};

/** Default threshold of scans recorded before the triage mode was removed. */
const LEGACY_TRIAGE_THRESHOLD = 0.3;

const disabledPi = (scan: ScanRecord): PiReportData => {
  const mode = scan.request?.piMode ?? "full";
  return {
    piCoverage: {
      ...(mode === "triage"
        ? {
            mode,
            threshold:
              scan.request?.piTriageThreshold ?? LEGACY_TRIAGE_THRESHOLD,
          }
        : { mode }),
      eligible: 0,
      selected: 0,
      checked: 0,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 0,
    },
    piProvenance: null,
  };
};

const savedPi = (
  scan: ScanRecord,
  decoded: DecodedScanSummary,
  files: readonly ConsolidatedFileRow[],
  usage: ScanUsage,
): PiReportData => {
  const saved = decoded.pi;
  const piCoverage = saved?.piCoverage;
  const piProvenance = saved?.piProvenance;
  if (piCoverage === undefined) throw invalid();
  if (
    piProvenance === undefined ||
    piProvenance === null ||
    (scan.request?.streams.includes("pi") === true &&
      piCoverage.mode !== (scan.request.piMode ?? "full")) ||
    // Full per-path Pi stamp and counters over Pi's eligible domain —
    // the one rule the CLI report writer applies too (spec
    // dashboard-history-coverage): both call piCoverageMatchesPaths, never copies.
    !piCoverageMatchesPaths(piCoverage, files, usage.piCalls)
  ) {
    throw invalid();
  }
  return { piCoverage, piProvenance };
};

export const reportPiData = (
  scan: ScanRecord,
  summary: Record<string, unknown>,
  files: readonly ConsolidatedFileRow[],
  findings: readonly { readonly piReviews?: readonly unknown[] }[],
  usage: ScanUsage,
): { readonly pi: PiReportData; readonly timings: ScanTimings } => {
  const decoded = decodeScanSummary(summary);
  const timings = decoded.timings;
  if (timings === undefined) throw invalid();
  return {
    timings,
    pi: enabled(scan, summary, files, findings, usage)
      ? savedPi(scan, decoded, files, usage)
      : disabledPi(scan),
  };
};
