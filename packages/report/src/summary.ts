import type { Finding, PiReportData, ScanOutcome } from "@codescan/core";

export type SummaryExcerptMode = "masked" | "revealed" | "not-stored";

/** Builds summary.json (spec catalog-report: "summary.json"): target,
 * timestamp, counts by verdict/kind/severity, per-stream coverage, pi usage,
 * detector versions, configHash, duration, reveal, excerpt mode, exit reason. */

export interface SummaryInput {
  readonly target: string;
  readonly generatedAt: string;
  readonly exitReason: "completed" | "aborted" | "failed";
  readonly reveal: boolean;
  readonly excerptMode?: SummaryExcerptMode;
  readonly configHash: string;
  readonly detectorVersions: readonly string[];
  readonly outcome: ScanOutcome;
  /** Complete C8 Pi report block (spec "summary.json") — required, never
   * synthesized: `piProvenance` is null only for a Pi-disabled run. */
  readonly pi: PiReportData;
}

const countBy = <T extends string>(values: readonly T[]): Record<T, number> => {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Object.fromEntries(counts) as Record<T, number>;
};

const verdictOf = (file: { readonly verdict: string }): string => file.verdict;

export const buildSummary = (input: SummaryInput) => ({
  target: input.target,
  generatedAt: input.generatedAt,
  exitReason: input.exitReason,
  reveal: input.reveal,
  excerptMode: input.excerptMode ?? (input.reveal ? "revealed" : "masked"),
  configHash: input.configHash,
  detectorVersions: [...input.detectorVersions].sort((a, b) =>
    a.localeCompare(b),
  ),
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
  // The resolved gate state — present whenever the run answered the
  // gate question, even when the answer was "off"; usage rides along
  // only when the gate actually called the service (spec catalog-report).
  ...(input.outcome.piGateStatus === undefined
    ? {}
    : {
        piGate: {
          status: input.outcome.piGateStatus,
          ...(input.outcome.piGateUsage === undefined
            ? {}
            : { usage: input.outcome.piGateUsage }),
        },
      }),
});
