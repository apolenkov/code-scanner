// Builds the deterministic summary.json document for a scan report.
import { type Finding, type PiReportData, type RunOutcome, type ScanOutcome } from "@codescan/core";

export type SummaryExcerptMode = "masked" | "revealed" | "not-stored";

/** Builds summary.json (spec catalog-report: "summary.json"): target,
 * timestamp, counts by verdict/kind/severity, per-stream coverage, pi usage,
 * detector versions, configHash, duration, reveal, excerpt mode, exit reason. */

export interface SummaryInput {
  readonly target: string;
  readonly generatedAt: string;
  readonly assessment: RunOutcome;
  readonly reveal: boolean;
  readonly excerptMode?: SummaryExcerptMode;
  readonly configHash: string;
  readonly detectorVersions: readonly string[];
  readonly outcome: Omit<ScanOutcome, "status" | "progress">;
  /** Complete Pi report block (spec "summary.json") — required, never
   * synthesized: `piProvenance` is null only for a Pi-disabled run. */
  readonly pi: PiReportData;
}

const countBy = <T extends string>(values: readonly T[]): Record<T, number> => {
  const groups = Map.groupBy(values, (value) => value);
  return Object.fromEntries(
    Array.from(groups, ([value, group]): [T, number] => [value, group.length]),
  ) as Record<T, number>;
};

const verdictOf = (file: { readonly verdict: string }): string => file.verdict;

const buildSummaryDocument = (input: SummaryInput, outcome: RunOutcome) => ({
  target: input.target,
  generatedAt: input.generatedAt,
  outcome,
  exitReason: reportExitReason(outcome),
  reveal: input.reveal,
  excerptMode: input.excerptMode ?? (input.reveal ? "revealed" : "masked"),
  configHash: input.configHash,
  detectorVersions: input.detectorVersions.toSorted((a, b) => a.localeCompare(b)),
  durationMs: input.outcome.durationMs,
  timings: input.outcome.timings,
  counts: {
    files: input.outcome.files.length,
    findings: input.outcome.findings.length,
    byVerdict: countBy(input.outcome.files.map(verdictOf)),
    byKind: countBy(input.outcome.findings.map((f: Finding) => f.kind)),
    bySeverity: countBy(input.outcome.findings.map((f: Finding) => f.severity)),
  },
  coverage: input.outcome.coverage,
  usage: input.outcome.usage,
  diagnostics: input.outcome.diagnostics,
  // Two-phase runs carry the pi selection block verbatim: mode, per-path
  // counters and per-SHA-group call count, plus the safe run provenance:
  // literal "unknown" is preserved, the Pi-disabled null is not dropped
  // (spec "summary.json").
  piCoverage: input.pi.piCoverage,
  piProvenance: input.pi.piProvenance,
});

const reportExitReason = (outcome: RunOutcome): "completed" | "failed" | "aborted" => {
  if (outcome.waiting === true) return "aborted";
  if (["completed", "completed-with-errors", "nothing-checked", "skipped"].includes(outcome.kind))
    return "completed";
  return outcome.kind === "failed" ? "failed" : "aborted";
};

export const buildSummary = (input: SummaryInput): ReturnType<typeof buildSummaryDocument> =>
  buildSummaryDocument(input, input.assessment);
