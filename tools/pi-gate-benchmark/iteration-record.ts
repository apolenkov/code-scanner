/// <reference types="node" />

// Iteration record assembly: lost-finding attribution (gate-caused vs Pi
// variance), AUC, threshold sweep and the bar verdict.

import type { CorpusBucket } from "./bank.js";
import type { IterationRecord } from "./evidence.js";
import type { GateScoring } from "./gate-score.js";
import type { Options } from "./measure-options.js";
import { auc, distribution, sweepThresholds } from "./metrics.js";
import type { PreparedCorpus } from "./prepare-corpus.js";
import type {
  GateService,
  ReportFindings,
  ReportSummary,
} from "./product-scan.js";

const SWEEP_START = 0.1;
const SWEEP_STEP = 0.05;
const SWEEP_COUNT = 11;
const SWEEP: readonly number[] = Array.from(
  { length: SWEEP_COUNT },
  (_, index) => SWEEP_START + index * SWEEP_STEP,
);
const BAR_MIN_FILTERED_SHARE = 0.3;

const BUCKETS: readonly CorpusBucket[] = [
  "sensitive",
  "clean",
  "borderline",
  "oss",
];

const bucketScores = (
  scoring: GateScoring,
  prepared: PreparedCorpus,
  bucket: CorpusBucket,
): number[] => {
  const wanted = new Set(
    prepared.labels
      .filter((row) => row.bucket === bucket)
      .map((row) => row.path),
  );
  return [...scoring.scores.entries()]
    .filter(([path]) => wanted.has(path))
    .map(([, score]) => score);
};

interface LabelSplit {
  readonly positives: number[];
  readonly negatives: number[];
}

const splitLabels = (
  scoring: GateScoring,
  prepared: PreparedCorpus,
): LabelSplit => {
  const byPath = new Map(prepared.labels.map((row) => [row.path, row]));
  const positives: number[] = [];
  const negatives: number[] = [];
  for (const [path, score] of scoring.scores) {
    const row = byPath.get(path);
    if (row === undefined) continue;
    if (row.bucket === "sensitive") positives.push(score);
    else if (row.bucket === "clean" || row.bucket === "borderline") {
      negatives.push(score);
    }
  }
  return { positives, negatives };
};

const byFindingId = (left: string, right: string): number =>
  left.localeCompare(right);

const gateCausedLosses = (
  lost: readonly string[],
  baseFindings: ReportFindings,
  gatedFindings: ReportFindings,
): number => {
  const filteredSet = new Set(gatedFindings.notSelectedPaths);
  return lost.filter((id) =>
    (baseFindings.pathsById.get(id) ?? []).every((path) =>
      filteredSet.has(path),
    ),
  ).length;
};

interface RecordInput {
  readonly label: string;
  readonly productSha: string;
  readonly options: Options;
  readonly prepared: PreparedCorpus;
  readonly service: GateService;
  readonly baseSummary: ReportSummary;
  readonly gatedSummary: ReportSummary;
  readonly baseFindings: ReportFindings;
  readonly gatedFindings: ReportFindings;
  readonly scoring: GateScoring;
  readonly lostIds: readonly string[];
}

type MetaFields = Pick<
  IterationRecord,
  | "label"
  | "date"
  | "productSha"
  | "threshold"
  | "seed"
  | "syntheticFiles"
  | "ossFiles"
  | "ossIncluded"
  | "ossReason"
  | "trackedFiles"
>;

type GateFields = Pick<
  IterationRecord,
  | "gateModel"
  | "gateRun"
  | "gateSnapshot"
  | "gateBase"
  | "gateReleaseDate"
  | "gateBackend"
  | "gateDtype"
  | "gateCalls"
  | "gateIn"
  | "gateOut"
  | "gateErrors"
>;

type UsageFields = Pick<
  IterationRecord,
  | "piModel"
  | "piDetector"
  | "piRevision"
  | "baselineCalls"
  | "baselineAttempts"
  | "baselineIn"
  | "baselineOut"
  | "baselineFindings"
  | "gatedCalls"
  | "gatedAttempts"
  | "gatedIn"
  | "gatedOut"
  | "gatedFindings"
  | "notSelected"
>;

const recordMeta = (input: RecordInput): MetaFields => ({
  label: input.label,
  date: new Date().toISOString(),
  productSha: input.productSha,
  threshold: input.options.threshold,
  seed: input.options.seed,
  syntheticFiles: input.prepared.corpus.labels.length,
  ossFiles: input.prepared.labels.length - input.prepared.corpus.labels.length,
  ossIncluded: input.prepared.ossIncluded,
  ossReason: input.prepared.ossReason,
  trackedFiles: input.prepared.tracked.length,
});

const recordGate = (input: RecordInput): GateFields => ({
  gateModel: input.service.name,
  gateRun: input.service.run,
  gateSnapshot: input.options.gateSnapshot,
  gateBase: input.service.base,
  gateReleaseDate: input.service.releaseDate,
  gateBackend: input.service.backend,
  gateDtype: input.service.dtype,
  gateCalls: input.scoring.calls,
  gateIn: input.scoring.inputTokens,
  gateOut: input.scoring.outputTokens,
  gateErrors: input.scoring.errors,
});

const recordUsage = (input: RecordInput): UsageFields => ({
  piModel: input.baseSummary.modelId,
  piDetector: input.baseSummary.detectorVersion,
  piRevision: input.baseSummary.modelRevision,
  baselineCalls: input.baseSummary.piCalls,
  baselineAttempts: input.baseSummary.piAttempts,
  baselineIn: input.baseSummary.piIn,
  baselineOut: input.baseSummary.piOut,
  baselineFindings: input.baseFindings.piIds.length,
  gatedCalls: input.gatedSummary.piCalls,
  gatedAttempts: input.gatedSummary.piAttempts,
  gatedIn: input.gatedSummary.piIn,
  gatedOut: input.gatedSummary.piOut,
  gatedFindings: input.gatedFindings.piIds.length,
  notSelected: input.gatedSummary.notSelected,
});

const completeCoverage = (input: RecordInput): boolean => {
  const baseline = input.baseSummary;
  const gated = input.gatedSummary;
  return (
    baseline.eligible > 0 &&
    baseline.selected === baseline.eligible &&
    baseline.checked === baseline.eligible &&
    baseline.notSelected === 0 &&
    gated.eligible === baseline.eligible &&
    gated.selected + gated.notSelected === gated.eligible &&
    gated.checked === gated.selected
  );
};

const summariesOf = (
  input: RecordInput,
  filteredShare: number,
  aucValue: number,
  lostInFiltered: number,
): IterationRecord => ({
  ...recordMeta(input),
  ...recordGate(input),
  ...recordUsage(input),
  filteredShare,
  lostIds: input.lostIds,
  lostInFiltered,
  lostInChecked: input.lostIds.length - lostInFiltered,
  aucValue,
  distRows: BUCKETS.map((bucket) => ({
    bucket,
    ...distribution(bucketScores(input.scoring, input.prepared, bucket)),
  })),
  sweepRows: sweepThresholds({
    scores: input.scoring.scores,
    findingsByPath: input.baseFindings.byPath,
    thresholds: SWEEP,
  }).map((row) => ({ ...row })),
  // Acceptance (owner decision 03.10, ADR 0014): zero reference findings
  // in gate-filtered files — a strict pairwise zero would measure Pi's
  // own variance, not the gate's harm.
  barTaken:
    completeCoverage(input) &&
    filteredShare >= BAR_MIN_FILTERED_SHARE &&
    lostInFiltered === 0,
});

export const buildRecord = (input: RecordInput): IterationRecord => {
  const { prepared, baseFindings, gatedFindings, scoring } = input;
  const lost = input.lostIds.slice().sort(byFindingId);
  const split = splitLabels(scoring, prepared);
  const eligible =
    input.gatedSummary.eligible === 0
      ? prepared.tracked.length
      : input.gatedSummary.eligible;
  const filteredShare = input.gatedSummary.notSelected / Math.max(eligible, 1);
  return summariesOf(
    { ...input, lostIds: lost },
    filteredShare,
    auc(split.positives, split.negatives),
    gateCausedLosses(lost, baseFindings, gatedFindings),
  );
};
