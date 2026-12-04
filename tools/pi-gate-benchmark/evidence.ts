/// <reference types="node" />

// Evidence rendering for the Pi-gate benchmark: the iteration record and
// the Russian summary filled from the footgun-free template (numbers and
// Latin marks only — prose lives in evidence-template.md).

const PERCENT = 100;

export interface DistributionRow {
  readonly bucket: string;
  readonly count: number;
  readonly min: number;
  readonly p25: number;
  readonly median: number;
  readonly p75: number;
  readonly max: number;
}

export interface SweepRow {
  readonly threshold: number;
  readonly filtered: number;
  readonly lostFindings: number;
  readonly lostFiles: number;
}

export interface IterationRecord {
  readonly label: string;
  readonly date: string;
  readonly productSha: string;
  readonly threshold: number;
  readonly seed: number;
  readonly syntheticFiles: number;
  readonly ossFiles: number;
  readonly ossIncluded: boolean;
  readonly ossReason: string;
  readonly trackedFiles: number;
  readonly gateModel: string;
  readonly gateRun: string;
  readonly gateSnapshot: string;
  readonly gateBase: string;
  readonly gateReleaseDate: string;
  readonly gateBackend: string;
  readonly gateDtype: string;
  readonly piModel: string;
  readonly piDetector: string;
  readonly piRevision: string;
  readonly baselineCalls: number;
  readonly baselineAttempts: number;
  readonly baselineIn: number;
  readonly baselineOut: number;
  readonly baselineFindings: number;
  readonly gatedCalls: number;
  readonly gatedAttempts: number;
  readonly gatedIn: number;
  readonly gatedOut: number;
  readonly gatedFindings: number;
  readonly notSelected: number;
  readonly filteredShare: number;
  readonly lostIds: readonly string[];
  /** Baseline findings fully inside gate-filtered files (gate-caused). */
  readonly lostInFiltered: number;
  /** Lost findings in files Pi checked in both runs (Pi variance). */
  readonly lostInChecked: number;
  readonly aucValue: number;
  readonly gateCalls: number;
  readonly gateIn: number;
  readonly gateOut: number;
  readonly gateErrors: number;
  readonly distRows: readonly DistributionRow[];
  readonly sweepRows: readonly SweepRow[];
  readonly barTaken: boolean;
}

const SHORT_DIGITS = 2;
const LONG_DIGITS = 3;

const fixed2 = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(SHORT_DIGITS) : "n/a";

const fixed3 = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(LONG_DIGITS) : "n/a";

const iterationsTable = (iterations: readonly IterationRecord[]): string =>
  iterations
    .map(
      (record) =>
        `| ${record.label} | ${record.threshold} | ${record.trackedFiles} | ` +
        `${record.notSelected} (${fixed2(record.filteredShare * PERCENT)} %) | ` +
        `${record.lostIds.length} | ${fixed3(record.aucValue)} | ` +
        `${record.barTaken ? "TAKEN" : "NOT_TAKEN"} |`,
    )
    .join("\n");

const distTable = (latest: IterationRecord): string =>
  latest.distRows
    .map(
      (row) =>
        `| ${row.bucket} | ${row.count} | ${fixed3(row.min)} | ${fixed3(row.p25)} | ` +
        `${fixed3(row.median)} | ${fixed3(row.p75)} | ${fixed3(row.max)} |`,
    )
    .join("\n");

const sweepTable = (latest: IterationRecord): string =>
  latest.sweepRows
    .map(
      (row) =>
        `| ${row.threshold.toFixed(SHORT_DIGITS)} | ${row.filtered} | ${row.lostFindings} | ` +
        `${row.lostFiles} |`,
    )
    .join("\n");

const CONDITIONS: readonly (readonly [
  string,
  (r: IterationRecord) => string,
])[] = [
  ["{{PRODUCT_SHA}}", (r) => r.productSha],
  ["{{GATE_MODEL}}", (r) => r.gateModel],
  ["{{GATE_RUN}}", (r) => r.gateRun],
  ["{{GATE_SNAPSHOT}}", (r) => r.gateSnapshot],
  ["{{GATE_BASE}}", (r) => r.gateBase],
  ["{{GATE_RELEASE_DATE}}", (r) => r.gateReleaseDate],
  ["{{GATE_BACKEND}}", (r) => r.gateBackend],
  ["{{GATE_DTYPE}}", (r) => r.gateDtype],
  ["{{PI_MODEL}}", (r) => r.piModel],
  ["{{PI_DETECTOR}}", (r) => r.piDetector],
  ["{{PI_REVISION}}", (r) => r.piRevision],
  ["{{SEED}}", (r) => String(r.seed)],
  ["{{SYNTH_COUNT}}", (r) => String(r.syntheticFiles)],
  ["{{OSS_COUNT}}", (r) => String(r.ossFiles)],
  ["{{THRESHOLD}}", (r) => String(r.threshold)],
  ["{{DATE}}", (r) => r.date],
  ["{{LABEL}}", (r) => r.label],
  ["{{FILES}}", (r) => String(r.trackedFiles)],
  ["{{FILTERED}}", (r) => String(r.notSelected)],
  ["{{FILTERED_PCT}}", (r) => fixed2(r.filteredShare * PERCENT)],
  ["{{LOST}}", (r) => String(r.lostIds.length)],
  ["{{LOST_GATE}}", (r) => String(r.lostInFiltered)],
  ["{{LOST_NOISE}}", (r) => String(r.lostInChecked)],
  ["{{AUC}}", (r) => fixed3(r.aucValue)],
  ["{{PI_CALLS_BASE}}", (r) => String(r.baselineCalls)],
  ["{{PI_ATTEMPTS_BASE}}", (r) => String(r.baselineAttempts)],
  ["{{PI_IN_BASE}}", (r) => String(r.baselineIn)],
  ["{{PI_OUT_BASE}}", (r) => String(r.baselineOut)],
  ["{{PI_FINDINGS_BASE}}", (r) => String(r.baselineFindings)],
  ["{{PI_CALLS_GATE}}", (r) => String(r.gatedCalls)],
  ["{{PI_ATTEMPTS_GATE}}", (r) => String(r.gatedAttempts)],
  ["{{PI_IN_GATE}}", (r) => String(r.gatedIn)],
  ["{{PI_OUT_GATE}}", (r) => String(r.gatedOut)],
  ["{{PI_FINDINGS_GATE}}", (r) => String(r.gatedFindings)],
  ["{{GATE_CALLS}}", (r) => String(r.gateCalls)],
  ["{{GATE_IN}}", (r) => String(r.gateIn)],
  ["{{GATE_OUT}}", (r) => String(r.gateOut)],
  ["{{GATE_ERRORS}}", (r) => String(r.gateErrors)],
];

export const renderEvidence = (
  template: string,
  generator: string,
  gateUrl: string,
  iterations: readonly IterationRecord[],
  latest: IterationRecord,
): string => {
  let filled = template;
  for (const [placeholder, read] of CONDITIONS) {
    filled = filled.replaceAll(placeholder, read(latest));
  }
  filled = filled
    .replaceAll("{{CORPUS_GENERATOR}}", generator)
    .replaceAll("{{OSS_ON_MARK}}", latest.ossIncluded ? "✓" : "—")
    .replaceAll("{{OSS_OFF_MARK}}", latest.ossIncluded ? "—" : "✓")
    .replaceAll("{{GATE_URL}}", gateUrl)
    .replaceAll("{{ITERATIONS_TABLE}}", iterationsTable(iterations))
    .replaceAll("{{DIST_TABLE}}", distTable(latest))
    .replaceAll("{{SWEEP_TABLE}}", sweepTable(latest))
    .replaceAll("{{BAR_TAKEN_MARK}}", latest.barTaken ? "✓" : "—")
    .replaceAll("{{BAR_NOT_TAKEN_MARK}}", latest.barTaken ? "—" : "✓");
  if (filled.includes("{{"))
    throw new Error("evidence: unfilled placeholder left");
  return filled;
};
