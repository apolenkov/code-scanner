import type { Finding } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { ObservedFinding } from "./recall-match.js";
import { categoryOf, matchFindings, streamFindings } from "./recall-match.js";
import type { RecallLabel } from "./recall-types.js";

const label = (
  caseId: string,
  path: string,
  startLine: number,
  endLine: number,
  extra: Partial<RecallLabel> = {},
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

const found = (
  paths: readonly string[],
  startLine: number,
  endLine: number,
  extra: Partial<ObservedFinding> = {},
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
    .sort();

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
  const oss = found(["a.ts"], 1, 1);
  const pi = found(["a.ts"], 2, 2, { detectors: ["pi"] });
  const both = found(["a.ts"], 3, 3, { detectors: ["oss", "pi"] });

  it("selects by detectors[] and keeps everything for the merged stream", () => {
    expect(streamFindings([oss, pi, both], "oss")).toEqual([oss, both]);
    expect(streamFindings([oss, pi, both], "pi")).toEqual([pi, both]);
    expect(streamFindings([oss, pi, both], "merged")).toEqual([oss, pi, both]);
  });
});

describe("matchFindings", () => {
  it("matches inclusive line ranges that touch at one line", () => {
    const labels = [label("l1", "a.ts", 7, 9)];
    expect(matchedIds(labels, [found(["a.ts"], 5, 7)])).toEqual(["l1"]);
    expect(matchedIds(labels, [found(["a.ts"], 9, 12)])).toEqual(["l1"]);
    expect(matchedIds(labels, [found(["a.ts"], 5, 6)])).toEqual([]);
    expect(matchedIds(labels, [found(["a.ts"], 10, 10)])).toEqual([]);
  });

  it("requires the same path and expands paths[] to every duplicate path", () => {
    const labels = [label("a", "one.env", 3, 3), label("b", "two.env", 3, 3)];
    expect(matchedIds(labels, [found(["one.env", "two.env"], 3, 3)])).toEqual([
      "a",
      "b",
    ]);
    expect(matchedIds(labels, [found(["other.env"], 3, 3)])).toEqual([]);
  });

  it("requires the same kind, or the same category at the category level", () => {
    const labels = [label("n", "a.ts", 2, 2, { kind: "personal-data" })];
    const finding = found(["a.ts"], 2, 2, { kind: "person-name" });
    expect(matchedIds(labels, [finding], "kind")).toEqual([]);
    expect(matchedIds(labels, [finding], "category")).toEqual(["n"]);
    const generic = found(["a.ts"], 2, 2, { kind: "agw-entity" });
    expect(matchedIds(labels, [generic], "category")).toEqual([]);
  });

  it("is one-to-one: one finding covers one label, the rest are missed", () => {
    const labels = [
      label("first", "a.ts", 1, 5),
      label("second", "a.ts", 5, 9),
    ];
    const result = matchFindings(labels, [found(["a.ts"], 5, 5)], "kind");
    expect(result.pairs.map((pair) => pair.label.caseId)).toEqual(["first"]);
    expect(result.missed.map((row) => row.caseId)).toEqual(["second"]);
  });

  it("assigns greedily in (path, line) order regardless of input order", () => {
    const labels = [label("late", "b.ts", 8, 8), label("early", "a.ts", 2, 2)];
    const findings = [found(["b.ts"], 8, 8), found(["a.ts"], 2, 2)];
    const result = matchFindings([...labels].reverse(), findings, "kind");
    expect(result.pairs.map((pair) => pair.label.caseId)).toEqual([
      "early",
      "late",
    ]);
  });

  it("takes the earliest finding for a label and reports the overlap as a duplicate", () => {
    const labels = [label("l", "a.ts", 4, 6)];
    const findings = [found(["a.ts"], 6, 6), found(["a.ts"], 4, 4)];
    const result = matchFindings(labels, findings, "kind");
    expect(result.pairs[0]?.observation.startLine).toBe(4);
    expect(result.duplicates.map((row) => row.startLine)).toEqual([6]);
    expect(result.falsePositives).toEqual([]);
  });

  it("counts unmatched findings elsewhere as false positives", () => {
    const labels = [label("l", "a.ts", 1, 1)];
    const result = matchFindings(
      labels,
      [found(["a.ts"], 1, 1), found(["a.ts"], 20, 20), found(["z.ts"], 1, 1)],
      "kind",
    );
    expect(
      result.falsePositives.map(({ observation }) => observation.path).sort(),
    ).toEqual(["a.ts", "z.ts"]);
  });

  it("reports findings without a span apart from matches and false positives", () => {
    const labels = [label("l", "a.ts", 1, 1)];
    const noSpan = found(["a.ts"], 1, 1);
    const result = matchFindings(
      labels,
      [
        { paths: noSpan.paths, kind: noSpan.kind, detectors: noSpan.detectors },
        found(["a.ts"], 0, 0),
      ],
      "kind",
    );
    expect(result.unlocated).toHaveLength(2);
    expect(result.pairs).toEqual([]);
    expect(result.falsePositives).toEqual([]);
    expect(result.missed.map((row) => row.caseId)).toEqual(["l"]);
  });

  it("attributes a false positive on a hard-negative to that label", () => {
    const labels = [
      label("neg", "a.ts", 3, 3, { truth: "hard-neg", expectedBy: [] }),
    ];
    const result = matchFindings(labels, [found(["a.ts"], 3, 3)], "kind");
    expect(result.pairs).toEqual([]);
    expect(result.missed).toEqual([]);
    expect(result.falsePositives).toHaveLength(1);
    expect(result.falsePositives[0]?.hardNegCaseId).toBe("neg");
  });

  it("attributes a different-kind finding on a decoy line to the hard-negative too", () => {
    const labels = [
      label("card", "a.ts", 3, 3, {
        truth: "hard-neg",
        kind: "personal-data",
        expectedBy: [],
      }),
    ];
    const result = matchFindings(
      labels,
      [found(["a.ts"], 3, 3, { kind: "credential-secret" })],
      "kind",
    );
    expect(result.falsePositives[0]?.hardNegCaseId).toBe("card");
  });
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
      matchFindings([label("l", "a.ts", 1, 1)], [asObserved(sample)], "kind")
        .pairs,
    ).toHaveLength(1);
  });
});
