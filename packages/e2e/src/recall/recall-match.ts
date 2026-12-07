// Matching rule of the recall corpus (OpenSpec capability recall-corpus).
// A finding matches a positive label when the label path is one of the
// finding's paths (`paths[]` is the dedupe group, every path counts), the
// kind agrees (or only the labelled-corpus category agrees, at the category level)
// and the inclusive line ranges intersect. Matching is one-to-one and greedy
// in (path, line) order. Idea ported from the removed earlier matcher
// (kept in the private history), without its maximum-matching step.

import type { FindingKind } from "@codescan/core";

import type { RecallLabel } from "./recall-types.js";

/** Metrics streams: `oss`/`pi` select findings by `detectors[]`; `merged`
 * is every finding of the run. */
export type RecallStream = "oss" | "pi" | "merged";
export type MatchLevel = "kind" | "category";
export type RecallCategory = "credentials" | "personal" | "corporate";

/** The part of a scanner `Finding` that matching reads. */
export interface ObservedFinding {
  readonly paths: readonly string[];
  readonly kind: FindingKind;
  readonly detectors: readonly string[];
  readonly span?: { readonly startLine: number; readonly endLine: number };
}

/** One finding expanded to one of its paths. */
export interface Observation {
  readonly path: string;
  readonly kind: FindingKind;
  readonly startLine: number;
  readonly endLine: number;
}

export interface MatchResult {
  /** Positive labels that found a partner, in matching order. */
  readonly pairs: readonly {
    readonly label: RecallLabel;
    readonly observation: Observation;
  }[];
  /** Positive labels without a partner. */
  readonly missed: readonly RecallLabel[];
  /** Unmatched observations that overlap no matched positive label. */
  readonly falsePositives: readonly {
    readonly observation: Observation;
    /** Set when the observation overlaps a hard-negative label. */
    readonly hardNegCaseId?: string;
  }[];
  /** Extra observations on an already matched positive (not precision noise). */
  readonly duplicates: readonly Observation[];
  /** Findings with no usable span: never matched, never false positives. */
  readonly unlocated: readonly ObservedFinding[];
}

const CATEGORY_BY_KIND: Readonly<Partial<Record<FindingKind, RecallCategory>>> =
  {
    "credential-secret": "credentials",
    "person-name": "personal",
    "personal-data": "personal",
    "corporate-sensitive": "corporate",
    "internal-domain": "corporate",
    "confidentiality-marker": "corporate",
  };

/** Labelled-corpus category; `agw-entity` and `classifier-sensitive` have none. */
export const categoryOf = (kind: FindingKind): RecallCategory | undefined =>
  CATEGORY_BY_KIND[kind];

export const streamFindings = (
  findings: readonly ObservedFinding[],
  stream: RecallStream,
): readonly ObservedFinding[] =>
  stream === "merged"
    ? findings
    : findings.filter((finding) => finding.detectors.includes(stream));

export const compareText = (left: string, right: string): number =>
  left === right ? 0 : left < right ? -1 : 1;

const byPathAndLine = (
  left: { path: string; startLine: number; endLine: number },
  right: { path: string; startLine: number; endLine: number },
): number =>
  compareText(left.path, right.path) ||
  left.startLine - right.startLine ||
  left.endLine - right.endLine;

const hasSpan = (finding: ObservedFinding): boolean =>
  finding.span !== undefined &&
  finding.span.startLine >= 1 &&
  finding.span.endLine >= finding.span.startLine;

const expand = (findings: readonly ObservedFinding[]): Observation[] =>
  findings
    .filter(hasSpan)
    .flatMap(({ paths, kind, span }) =>
      [...new Set(paths)].map((path) => ({
        path,
        kind,
        startLine: span?.startLine ?? 0,
        endLine: span?.endLine ?? 0,
      })),
    )
    .sort(byPathAndLine);

const sameKey = (
  left: FindingKind,
  right: FindingKind,
  level: MatchLevel,
): boolean =>
  level === "kind"
    ? left === right
    : categoryOf(left) !== undefined && categoryOf(left) === categoryOf(right);

const sharesLines = (label: RecallLabel, observation: Observation): boolean =>
  label.path === observation.path &&
  label.span.startLine <= observation.endLine &&
  observation.startLine <= label.span.endLine;

const overlaps = (
  label: RecallLabel,
  observation: Observation,
  level: MatchLevel,
): boolean =>
  sameKey(label.kind, observation.kind, level) &&
  sharesLines(label, observation);

const labelOrder = (left: RecallLabel, right: RecallLabel): number =>
  byPathAndLine(
    { path: left.path, ...left.span },
    { path: right.path, ...right.span },
  ) || compareText(left.caseId, right.caseId);

/** Greedy one-to-one pass: each positive label, in (path, line) order,
 * takes the first free overlapping observation. */
const assignPositives = (
  positives: readonly RecallLabel[],
  observations: readonly Observation[],
  level: MatchLevel,
): Pick<MatchResult, "pairs" | "missed"> & {
  used: ReadonlySet<Observation>;
} => {
  const used = new Set<Observation>();
  const pairs: { label: RecallLabel; observation: Observation }[] = [];
  const missed: RecallLabel[] = [];
  for (const label of positives) {
    const partner = observations.find(
      (candidate) => !used.has(candidate) && overlaps(label, candidate, level),
    );
    if (partner === undefined) {
      missed.push(label);
    } else {
      used.add(partner);
      pairs.push({ label, observation: partner });
    }
  }
  return { pairs, missed, used };
};

/** Splits leftovers into duplicates of a matched positive (same kind or
 * category) and false positives (attributed to a hard-negative by lines). */
const classifyLeftovers = (
  labels: readonly RecallLabel[],
  matched: readonly RecallLabel[],
  leftovers: readonly Observation[],
  level: MatchLevel,
): Pick<MatchResult, "falsePositives" | "duplicates"> => {
  const hardNegs = labels
    .filter((row) => row.truth === "hard-neg")
    .sort(labelOrder);
  const duplicates: Observation[] = [];
  const falsePositives: MatchResult["falsePositives"][number][] = [];
  for (const observation of leftovers) {
    if (matched.some((label) => overlaps(label, observation, level))) {
      duplicates.push(observation);
      continue;
    }
    // A decoy is hit by ANY finding on its lines: the decoy text is what
    // misled the detector, whichever kind it reported.
    const hardNeg = hardNegs.find((label) => sharesLines(label, observation));
    falsePositives.push(
      hardNeg === undefined
        ? { observation }
        : { observation, hardNegCaseId: hardNeg.caseId },
    );
  }
  return { falsePositives, duplicates };
};

export const matchFindings = (
  labels: readonly RecallLabel[],
  findings: readonly ObservedFinding[],
  level: MatchLevel,
): MatchResult => {
  const observations = expand(findings);
  const positives = labels
    .filter((row) => row.truth === "pos")
    .sort(labelOrder);
  const { pairs, missed, used } = assignPositives(
    positives,
    observations,
    level,
  );
  return {
    pairs,
    missed,
    ...classifyLeftovers(
      labels,
      pairs.map((pair) => pair.label),
      observations.filter((row) => !used.has(row)),
      level,
    ),
    unlocated: findings.filter((finding) => !hasSpan(finding)),
  };
};
