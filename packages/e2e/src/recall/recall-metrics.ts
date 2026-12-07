// Recall metrics over the matcher: TP/FN/FP/recall/precision per stream x
// kind (and x labelled-corpus category), false positives on hard-negatives and in
// clean files, and the contract recall against `expectedBy`.

import type { FindingKind } from "@codescan/core";

import type {
  MatchResult,
  ObservedFinding,
  RecallStream,
} from "./recall-match.js";
import {
  categoryOf,
  compareText,
  matchFindings,
  streamFindings,
} from "./recall-match.js";
import type { RecallLabel } from "./recall-types.js";

export interface Counts {
  readonly tp: number;
  readonly fn: number;
  readonly fp: number;
  readonly recall: number | null;
  readonly precision: number | null;
}

export interface ContractCounts {
  readonly expected: number;
  readonly found: number;
  readonly recall: number | null;
}

export interface StreamMetrics {
  readonly total: Counts;
  readonly byKind: Readonly<Record<string, Counts>>;
  readonly byCategory: Readonly<Record<string, Counts>>;
  /** Extra findings on an already matched positive (excluded from FP). */
  readonly duplicates: number;
  /** Findings without a span (excluded from every other number). */
  readonly unlocated: number;
  readonly hardNeg: {
    readonly total: number;
    readonly hit: number;
    readonly rate: number | null;
  };
  readonly falsePositivesInClean: number;
  readonly contract: {
    readonly total: ContractCounts;
    readonly byKind: Readonly<Record<string, ContractCounts>>;
  };
  /** Positive labels without a partner (all streams' labels, sorted). */
  readonly missed: readonly string[];
  /** Missed labels whose `expectedBy` names this stream. */
  readonly contractMissed: readonly string[];
  /** `path:line:kind` of every false positive, sorted, no excerpts. */
  readonly falsePositives: readonly string[];
}

export interface RecallReport {
  readonly schemaVersion: 1;
  readonly labels: {
    readonly positive: number;
    readonly hardNeg: number;
    readonly cleanFiles: number;
  };
  readonly streams: Readonly<Partial<Record<RecallStream, StreamMetrics>>>;
}

export interface RecallInput {
  readonly labels: readonly RecallLabel[];
  readonly cleanPaths: readonly string[];
  readonly findings: readonly ObservedFinding[];
  readonly streams?: readonly RecallStream[];
}

const ALL_STREAMS: readonly RecallStream[] = ["oss", "pi", "merged"];
const UNCATEGORIZED = "uncategorized";
const DECIMALS = 10_000;

const ratio = (part: number, whole: number): number | null =>
  whole === 0 ? null : Math.round((part / whole) * DECIMALS) / DECIMALS;

const countsOf = (tp: number, fn: number, fp: number): Counts => ({
  tp,
  fn,
  fp,
  recall: ratio(tp, tp + fn),
  precision: ratio(tp, tp + fp),
});

const sortedKeys = <T>(map: ReadonlyMap<string, T>): string[] =>
  [...map.keys()].sort(compareText);

const tally = (
  match: MatchResult,
  keyOf: (kind: FindingKind) => string,
): Record<string, Counts> => {
  const tallies = new Map<string, { tp: number; fn: number; fp: number }>();
  const bump = (kind: FindingKind, field: "tp" | "fn" | "fp"): void => {
    const key = keyOf(kind);
    const row = tallies.get(key) ?? { tp: 0, fn: 0, fp: 0 };
    row[field] += 1;
    tallies.set(key, row);
  };
  match.pairs.forEach((pair) => bump(pair.label.kind, "tp"));
  match.missed.forEach((label) => bump(label.kind, "fn"));
  match.falsePositives.forEach((row) => bump(row.observation.kind, "fp"));
  return Object.fromEntries(
    sortedKeys(tallies).map((key) => {
      const row = tallies.get(key) ?? { tp: 0, fn: 0, fp: 0 };
      return [key, countsOf(row.tp, row.fn, row.fp)];
    }),
  );
};

const expectedFrom = (label: RecallLabel, stream: RecallStream): boolean =>
  stream === "merged"
    ? label.expectedBy.length > 0
    : label.expectedBy.includes(stream);

const contractOf = (
  labels: readonly RecallLabel[],
  matched: ReadonlySet<string>,
): ContractCounts => ({
  expected: labels.length,
  found: labels.filter((label) => matched.has(label.caseId)).length,
  recall: ratio(
    labels.filter((label) => matched.has(label.caseId)).length,
    labels.length,
  ),
});

const contractMetrics = (
  positives: readonly RecallLabel[],
  match: MatchResult,
  stream: RecallStream,
): Pick<StreamMetrics, "contract" | "contractMissed"> => {
  const matched = new Set(match.pairs.map((pair) => pair.label.caseId));
  const expected = positives.filter((label) => expectedFrom(label, stream));
  const kinds = [...new Set(expected.map((label) => label.kind))].sort(
    compareText,
  );
  return {
    contract: {
      total: contractOf(expected, matched),
      byKind: Object.fromEntries(
        kinds.map((kind) => [
          kind,
          contractOf(
            expected.filter((label) => label.kind === kind),
            matched,
          ),
        ]),
      ),
    },
    contractMissed: expected
      .filter((label) => !matched.has(label.caseId))
      .map((label) => label.caseId)
      .sort(compareText),
  };
};

const hardNegMetrics = (
  labels: readonly RecallLabel[],
  match: MatchResult,
): StreamMetrics["hardNeg"] => {
  const total = labels.filter((label) => label.truth === "hard-neg").length;
  const hit = new Set(
    match.falsePositives.flatMap((row) => row.hardNegCaseId ?? []),
  ).size;
  return { total, hit, rate: ratio(hit, total) };
};

const falsePositiveList = (match: MatchResult): string[] =>
  [
    ...new Set(
      match.falsePositives.map(
        ({ observation: o }) => `${o.path}:${o.startLine}:${o.kind}`,
      ),
    ),
  ].sort(compareText);

const streamMetrics = (
  input: RecallInput,
  stream: RecallStream,
): StreamMetrics => {
  const findings = streamFindings(input.findings, stream);
  const kindMatch = matchFindings(input.labels, findings, "kind");
  const categoryMatch = matchFindings(input.labels, findings, "category");
  const positives = input.labels.filter((label) => label.truth === "pos");
  const clean = new Set(input.cleanPaths);
  return {
    total: countsOf(
      kindMatch.pairs.length,
      kindMatch.missed.length,
      kindMatch.falsePositives.length,
    ),
    byKind: tally(kindMatch, (kind) => kind),
    byCategory: tally(
      categoryMatch,
      (kind) => categoryOf(kind) ?? UNCATEGORIZED,
    ),
    duplicates: kindMatch.duplicates.length,
    unlocated: kindMatch.unlocated.length,
    hardNeg: hardNegMetrics(input.labels, kindMatch),
    falsePositivesInClean: kindMatch.falsePositives.filter((row) =>
      clean.has(row.observation.path),
    ).length,
    ...contractMetrics(positives, kindMatch, stream),
    missed: kindMatch.missed.map((label) => label.caseId).sort(compareText),
    falsePositives: falsePositiveList(kindMatch),
  };
};

export const computeRecallReport = (input: RecallInput): RecallReport => {
  const streams = ALL_STREAMS.filter((stream) =>
    (input.streams ?? ALL_STREAMS).includes(stream),
  );
  return {
    schemaVersion: 1,
    labels: {
      positive: input.labels.filter((label) => label.truth === "pos").length,
      hardNeg: input.labels.filter((label) => label.truth === "hard-neg")
        .length,
      cleanFiles: new Set(input.cleanPaths).size,
    },
    streams: Object.fromEntries(
      streams.map((stream) => [stream, streamMetrics(input, stream)]),
    ),
  };
};
