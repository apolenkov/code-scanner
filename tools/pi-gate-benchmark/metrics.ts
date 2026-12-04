/// <reference types="node" />

// Pure metrics for the Pi-gate benchmark: AUC, score distributions and
// threshold sweeps. No I/O — covered by unit tests.

const TIE_WEIGHT = 0.5;
const PROB_MIN = 0;
const PROB_Q1 = 0.25;
const PROB_MEDIAN = 0.5;
const PROB_Q3 = 0.75;
const PROB_MAX = 1;
const HISTOGRAM_BINS = 10;
const SCORE_CEILING = 0.999999;

/** Rank-based AUC (Mann–Whitney), ties count one half. */
export const auc = (
  positives: readonly number[],
  negatives: readonly number[],
): number => {
  if (positives.length === 0 || negatives.length === 0) return Number.NaN;
  let wins = 0;
  for (const positive of positives) {
    for (const negative of negatives) {
      if (positive > negative) wins += 1;
      else if (positive === negative) wins += TIE_WEIGHT;
    }
  }
  return wins / (positives.length * negatives.length);
};

const quantile = (sorted: readonly number[], probability: number): number => {
  if (sorted.length === 0) return Number.NaN;
  const last = sorted[sorted.length - 1];
  if (last === undefined) return Number.NaN;
  const ranked = Math.floor((sorted.length - 1) * probability);
  return sorted[ranked] ?? last;
};

interface Distribution {
  readonly count: number;
  readonly min: number;
  readonly p25: number;
  readonly median: number;
  readonly p75: number;
  readonly max: number;
}

export const distribution = (scores: readonly number[]): Distribution => {
  const sorted = [...scores].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: quantile(sorted, PROB_MIN),
    p25: quantile(sorted, PROB_Q1),
    median: quantile(sorted, PROB_MEDIAN),
    p75: quantile(sorted, PROB_Q3),
    max: quantile(sorted, PROB_MAX),
  };
};

const binOf = (score: number): number => {
  const clamped = Math.min(SCORE_CEILING, Math.max(0, score));
  return Math.floor(clamped * HISTOGRAM_BINS);
};

/** Ten-bin histogram over [0, 1] for score-shape reporting. */
export const histogram = (scores: readonly number[]): readonly number[] => {
  const bins = new Array<number>(HISTOGRAM_BINS).fill(0);
  for (const score of scores) {
    const bin = bins[binOf(score)];
    if (bin !== undefined) bins[binOf(score)] = bin + 1;
  }
  return bins;
};

/** Findings of one finding id lost between the paired runs. */
export const lostFindingIds = (
  baselineIds: readonly string[],
  gatedIds: readonly string[],
): readonly string[] => {
  const gated = new Set(gatedIds);
  return baselineIds.filter((id) => !gated.has(id));
};

interface ThresholdPoint {
  readonly threshold: number;
  /** Files with score below the threshold (would be filtered). */
  readonly filtered: number;
  /** Baseline findings in filtered files (would be lost). */
  readonly lostFindings: number;
  /** Distinct files carrying lost findings. */
  readonly lostFiles: number;
}

/**
 * Analytic sweep: at each threshold, which files the gate would filter
 * and how many baseline findings live in them. The paired product runs
 * validate the operating point; the sweep justifies it.
 */
export const sweepThresholds = (input: {
  readonly scores: ReadonlyMap<string, number>;
  /** Baseline finding ids per file path. */
  readonly findingsByPath: ReadonlyMap<string, readonly string[]>;
  readonly thresholds: readonly number[];
}): readonly ThresholdPoint[] =>
  input.thresholds.map((threshold) => {
    const filtered = [...input.scores.keys()].filter(
      (path) => (input.scores.get(path) ?? 1) < threshold,
    );
    const filteredSet = new Set(filtered);
    const lostEntries = [...input.findingsByPath.entries()].filter(([path]) =>
      filteredSet.has(path),
    );
    return {
      threshold,
      filtered: filtered.length,
      lostFindings: lostEntries.flatMap(([, ids]) => ids).length,
      lostFiles: new Set(lostEntries.map(([path]) => path)).size,
    };
  });
