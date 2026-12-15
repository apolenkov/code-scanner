import type {
  PiCoverageCounts,
  PiCoverageSummary,
  PiReportData,
} from "../scan-stream-control/scan-types.js";

const ZERO_COUNTS: PiCoverageCounts = {
  eligible: 0,
  selected: 0,
  checked: 0,
  notSelected: 0,
  errors: 0,
  technicalSkipped: 0,
  calls: 0,
};

/** Pi report block for a disabled Pi stream: zero counters and null
 * provenance. `mode`/`threshold` keep legacy triage summaries readable. */
export const piDisabledReport = (
  mode: PiCoverageSummary["mode"] = "full",
  threshold = 0,
): PiReportData => ({
  piCoverage: mode === "triage" ? { mode, threshold, ...ZERO_COUNTS } : { mode, ...ZERO_COUNTS },
  piProvenance: null,
});
