// Finding ordering — the comparator stack behind sortFindings. Pure and
// DOM-free like the rest of the viewer model; split from model.ts so each
// module stays inside the file-size budget.

import type { Finding } from "@codescan/core";

export type FindingSortBy = "severity" | "file" | "source";

const SEVERITY_ORDER: readonly Finding["severity"][] = [
  "high",
  "medium",
  "low",
];

export const compareText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

/** Rank inside SEVERITY_ORDER; a wire value outside the union sorts last,
 * not first via indexOf(-1). */
const severityRank = (severity: Finding["severity"]): number => {
  const rank = SEVERITY_ORDER.indexOf(severity);
  return rank === -1 ? SEVERITY_ORDER.length : rank;
};

const compareSeverity = (a: Finding, b: Finding): number =>
  severityRank(a.severity) - severityRank(b.severity);

/** Element-wise path comparison: serializing the arrays compares their JSON
 * punctuation, so ["a"] would sort *after* ["a","b"] ("]" > ","). */
const compareFile = (a: Finding, b: Finding): number => {
  const left = [...a.paths].sort((x, y) => x.localeCompare(y, "en"));
  const right = [...b.paths].sort((x, y) => x.localeCompare(y, "en"));
  for (const [index, path] of left.entries()) {
    const other = right[index];
    if (other === undefined) return 1;
    const order = compareText(path, other);
    if (order !== 0) return order;
  }
  return left.length === right.length ? 0 : -1;
};

const sourceKey = (finding: Finding): string =>
  JSON.stringify([
    [...finding.detectors].sort((left, right) =>
      left.localeCompare(right, "en"),
    ),
    [...(finding.engines ?? [])].sort((left, right) =>
      left.localeCompare(right, "en"),
    ),
  ]);

const compareSource = (a: Finding, b: Finding): number =>
  compareText(sourceKey(a), sourceKey(b));

const compareStableTail = (a: Finding, b: Finding): number =>
  compareText(a.id, b.id) ||
  compareText(a.kind, b.kind) ||
  (a.span?.startLine ?? 0) - (b.span?.startLine ?? 0) ||
  (a.span?.endLine ?? 0) - (b.span?.endLine ?? 0) ||
  compareText(a.confidence, b.confidence) ||
  compareText(a.excerpt, b.excerpt);

type FindingComparator = (a: Finding, b: Finding) => number;
type FindingComparatorOrder = readonly [
  FindingComparator,
  FindingComparator,
  FindingComparator,
];

const SORT_COMPARATORS: Readonly<
  Record<FindingSortBy, FindingComparatorOrder>
> = {
  severity: [compareSeverity, compareFile, compareSource],
  file: [compareFile, compareSeverity, compareSource],
  source: [compareSource, compareSeverity, compareFile],
};

export const compareFindings = (
  a: Finding,
  b: Finding,
  sortBy: FindingSortBy = "severity",
): number => {
  const [primary, secondary, tertiary] = SORT_COMPARATORS[sortBy];
  return (
    primary(a, b) ||
    secondary(a, b) ||
    tertiary(a, b) ||
    compareStableTail(a, b)
  );
};

export const sortFindings = (
  findings: readonly Finding[],
  sortBy: FindingSortBy = "severity",
): readonly Finding[] =>
  [...findings].sort((a, b) => compareFindings(a, b, sortBy));
