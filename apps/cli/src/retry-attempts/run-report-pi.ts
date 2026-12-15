import type {
  PiCoverageSummary,
  PiReportData,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import { piCoverageMatchesPaths, piDisabledReport } from "@codescan/core";

/** The run is in full mode, and the counters reconcile with the per-path
 * states over Pi's eligible domain — the one rule the history export applies
 * too (spec catalog-report). */
const validPiCoverage = (coverage: PiCoverageSummary, outcome: ScanOutcome): boolean =>
  coverage.mode === "full" &&
  piCoverageMatchesPaths(coverage, outcome.files, outcome.usage.piCalls);

export const piReportDataFrom = (
  outcome: ScanOutcome,
  config: ResolvedScanConfig,
): PiReportData => {
  const { piCoverage, piProvenance } = outcome;
  if (!config.streams.includes("pi")) {
    return piDisabledReport();
  }
  if (piCoverage === undefined || piProvenance === undefined || piProvenance === null) {
    throw new Error("scan: required Pi report metadata unavailable");
  }
  if (!validPiCoverage(piCoverage, outcome)) {
    throw new Error("scan: Pi report metadata is inconsistent");
  }
  return { piCoverage, piProvenance };
};
