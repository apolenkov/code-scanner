import type {
  PiCoverageSummary,
  PiReportData,
  ResolvedScanConfig,
  ScanOutcome,
} from "@codescan/core";
import { piCoverageMatchesPaths } from "@codescan/core";

/** The run is in full mode, and the counters reconcile with the per-path
 * states over Pi's eligible domain — the one rule the history export applies
 * too (spec catalog-report). */
const validPiCoverage = (
  coverage: PiCoverageSummary,
  outcome: ScanOutcome,
): boolean =>
  coverage.mode === "full" &&
  piCoverageMatchesPaths(coverage, outcome.files, outcome.usage.piCalls);

const piDisabledData = (): PiReportData => ({
  piCoverage: {
    mode: "full",
    eligible: 0,
    selected: 0,
    checked: 0,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 0,
  },
  piProvenance: null,
});

export const piReportDataFrom = (
  outcome: ScanOutcome,
  config: ResolvedScanConfig,
): PiReportData => {
  const { piCoverage, piProvenance } = outcome;
  if (!config.streams.includes("pi")) {
    return piDisabledData();
  }
  if (
    piCoverage === undefined ||
    piProvenance === undefined ||
    piProvenance === null
  ) {
    throw new Error("scan: required Pi report metadata unavailable");
  }
  if (!validPiCoverage(piCoverage, outcome)) {
    throw new Error("scan: Pi report metadata is inconsistent");
  }
  return { piCoverage, piProvenance };
};
