import type { Finding } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { RecallLabel } from "../recall-corpus/recall-types.js";
import type { ObservedFinding } from "./recall-match.js";
import { categoryOf, matchFindings, streamFindings } from "./recall-match.js";

type LabelSpec = Partial<RecallLabel> & {
  readonly startLine: number;
  readonly endLine?: number;
};

const label = (
  caseId: string,
  path: string,
  { startLine, endLine = startLine, ...extra }: LabelSpec,
): RecallLabel => ({
  caseId,
  family: "test",
  path,
  truth: "pos",
  kind: "credential-secret",
  span: { startLine, endLine },
  expectedBy: ["oss"],
  format: "ts",
  encoding: "utf8",
  placement: "inline",
  ...extra,
});

type FoundSpec = Partial<ObservedFinding> & {
  readonly startLine: number;
  readonly endLine?: number;
};

const found = (
  paths: readonly string[],
  { startLine, endLine = startLine, ...extra }: FoundSpec,
): ObservedFinding => ({
  paths,
  kind: "credential-secret",
  detectors: ["oss"],
  span: { startLine, endLine },
  ...extra,
});

const matchedIds = (
  labels: readonly RecallLabel[],
  findings: readonly ObservedFinding[],
  level: "kind" | "category" = "kind",
): string[] =>
  matchFindings(labels, findings, level)
    .pairs.map((pair) => pair.label.caseId)
    .toSorted((a, b) => a.localeCompare(b));

const touchingRangesTest = (): void => {
  it("matches inclusive line ranges that touch at one line", () => {
    const labels = [label("l1", "a.ts", { startLine: 7, endLine: 9 })];
    expect(matchedIds(labels, [found(["a.ts"], { startLine: 5, endLine: 7 })])).toEqual(["l1"]);
    expect(matchedIds(labels, [found(["a.ts"], { startLine: 9, endLine: 12 })])).toEqual(["l1"]);
    expect(matchedIds(labels, [found(["a.ts"], { startLine: 5, endLine: 6 })])).toEqual([]);
    expect(matchedIds(labels, [found(["a.ts"], { startLine: 10, endLine: 10 })])).toEqual([]);
  });
};

const duplicatePathsTest = (): void => {
  it("requires the same path and expands paths[] to every duplicate path", () => {
    const labels = [
      label("a", "one.env", { startLine: 3, endLine: 3 }),
      label("b", "two.env", { startLine: 3, endLine: 3 }),
    ];
    expect(matchedIds(labels, [found(["one.env", "two.env"], { startLine: 3 })])).toEqual([
      "a",
      "b",
    ]);
    expect(matchedIds(labels, [found(["other.env"], { startLine: 3 })])).toEqual([]);
  });
};

const categoryLevelTest = (): void => {
  it("requires the same kind, or the same category at the category level", () => {
    const labels = [label("n", "a.ts", { startLine: 2, kind: "personal-data" })];
    const finding = found(["a.ts"], { startLine: 2, kind: "person-name" });
    expect(matchedIds(labels, [finding], "kind")).toEqual([]);
    expect(matchedIds(labels, [finding], "category")).toEqual(["n"]);
    const generic = found(["a.ts"], { startLine: 2, kind: "agw-entity" });
    expect(matchedIds(labels, [generic], "category")).toEqual([]);
  });
};

const oneToOneTest = (): void => {
  it("is one-to-one: one finding covers one label, the rest are missed", () => {
    const labels = [
      label("first", "a.ts", { startLine: 1, endLine: 5 }),
      label("second", "a.ts", { startLine: 5, endLine: 9 }),
    ];
    const result = matchFindings(labels, [found(["a.ts"], { startLine: 5 })], "kind");
    expect(result.pairs.map((pair) => pair.label.caseId)).toEqual(["first"]);
    expect(result.missed.map((row) => row.caseId)).toEqual(["second"]);
  });
};

const greedyOrderTest = (): void => {
  it("assigns greedily in (path, line) order regardless of input order", () => {
    const labels = [
      label("late", "b.ts", { startLine: 8 }),
      label("early", "a.ts", { startLine: 2 }),
    ];
    const findings = [found(["b.ts"], { startLine: 8 }), found(["a.ts"], { startLine: 2 })];
    const result = matchFindings([...labels].reverse(), findings, "kind");
    expect(result.pairs.map((pair) => pair.label.caseId)).toEqual(["early", "late"]);
  });
};

const duplicateOverlapTest = (): void => {
  it("takes the earliest finding for a label and reports the overlap as a duplicate", () => {
    const labels = [label("l", "a.ts", { startLine: 4, endLine: 6 })];
    const findings = [found(["a.ts"], { startLine: 6 }), found(["a.ts"], { startLine: 4 })];
    const result = matchFindings(labels, findings, "kind");
    expect(result.pairs[0]?.observation.startLine).toBe(4);
    expect(result.duplicates.map((row) => row.startLine)).toEqual([6]);
    expect(result.falsePositives).toEqual([]);
  });
};

const unmatchedFalsePositiveTest = (): void => {
  it("counts unmatched findings elsewhere as false positives", () => {
    const labels = [label("l", "a.ts", { startLine: 1 })];
    const result = matchFindings(
      labels,
      [
        found(["a.ts"], { startLine: 1 }),
        found(["a.ts"], { startLine: 20 }),
        found(["z.ts"], { startLine: 1 }),
      ],
      "kind",
    );
    expect(
      result.falsePositives
        .map(({ observation }) => observation.path)
        .toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(["a.ts", "z.ts"]);
  });
};

const unlocatedTest = (): void => {
  it("reports findings without a span apart from matches and false positives", () => {
    const labels = [label("l", "a.ts", { startLine: 1 })];
    const noSpan = found(["a.ts"], { startLine: 1 });
    const result = matchFindings(
      labels,
      [
        { paths: noSpan.paths, kind: noSpan.kind, detectors: noSpan.detectors },
        found(["a.ts"], { startLine: 0 }),
      ],
      "kind",
    );
    expect(result.unlocated).toHaveLength(2);
    expect(result.pairs).toEqual([]);
    expect(result.falsePositives).toEqual([]);
    expect(result.missed.map((row) => row.caseId)).toEqual(["l"]);
  });
};

const hardNegAttributionTest = (): void => {
  it("attributes a false positive on a hard-negative to that label", () => {
    const labels = [label("neg", "a.ts", { startLine: 3, truth: "hard-neg", expectedBy: [] })];
    const result = matchFindings(labels, [found(["a.ts"], { startLine: 3 })], "kind");
    expect(result.pairs).toEqual([]);
    expect(result.missed).toEqual([]);
    expect(result.falsePositives).toHaveLength(1);
    expect(result.falsePositives[0]?.hardNegCaseId).toBe("neg");
  });
};

const hardNegDifferentKindTest = (): void => {
  it("attributes a different-kind finding on a decoy line to the hard-negative too", () => {
    const labels = [
      label("card", "a.ts", {
        startLine: 3,
        truth: "hard-neg",
        kind: "personal-data",
        expectedBy: [],
      }),
    ];
    const result = matchFindings(
      labels,
      [found(["a.ts"], { startLine: 3, kind: "credential-secret" })],
      "kind",
    );
    expect(result.falsePositives[0]?.hardNegCaseId).toBe("card");
  });
};

describe("categoryOf", () => {
  it("maps kinds to the three labelled-corpus categories", () => {
    expect(categoryOf("credential-secret")).toBe("credentials");
    expect(categoryOf("person-name")).toBe("personal");
    expect(categoryOf("personal-data")).toBe("personal");
    expect(categoryOf("corporate-sensitive")).toBe("corporate");
    expect(categoryOf("internal-domain")).toBe("corporate");
    expect(categoryOf("confidentiality-marker")).toBe("corporate");
  });

  it("gives no category to generic AGW and obsolete kinds", () => {
    expect(categoryOf("agw-entity")).toBeUndefined();
    expect(categoryOf("classifier-sensitive")).toBeUndefined();
  });
});

describe("streamFindings", () => {
  const oss = found(["a.ts"], { startLine: 1 });
  const pi = found(["a.ts"], { startLine: 2, detectors: ["pi"] });
  const both = found(["a.ts"], { startLine: 3, detectors: ["oss", "pi"] });

  it("selects by detectors[] and keeps everything for the merged stream", () => {
    expect(streamFindings([oss, pi, both], "oss")).toEqual([oss, both]);
    expect(streamFindings([oss, pi, both], "pi")).toEqual([pi, both]);
    expect(streamFindings([oss, pi, both], "merged")).toEqual([oss, pi, both]);
  });
});

describe("matchFindings", () => {
  touchingRangesTest();
  duplicatePathsTest();
  categoryLevelTest();
  oneToOneTest();
  greedyOrderTest();
  duplicateOverlapTest();
  unmatchedFalsePositiveTest();
  unlocatedTest();
  hardNegAttributionTest();
  hardNegDifferentKindTest();
});

describe("ObservedFinding", () => {
  it("accepts the scanner Finding as is", () => {
    const asObserved = (finding: Finding): ObservedFinding => finding;
    const sample: Finding = {
      id: "f1",
      paths: ["a.ts"],
      kind: "credential-secret",
      detectors: ["oss"],
      severity: "high",
      span: { startLine: 1, endLine: 1 },
      excerpt: "",
      confidence: "high",
      detectorVersion: "test",
    };
    expect(
      matchFindings([label("l", "a.ts", { startLine: 1 })], [asObserved(sample)], "kind").pairs,
    ).toHaveLength(1);
  });
});
