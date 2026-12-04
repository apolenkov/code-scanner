import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import { buildRecallCorpus, RECALL_DEFAULT_SEED } from "./recall-corpus.js";
import type { ObservedFinding } from "./recall-match.js";
import { computeRecallReport } from "./recall-metrics.js";
import {
  missedLabelLines,
  reportJson,
  reportMarkdown,
  writeRecallReport,
} from "./recall-report.js";
import type { RecallLabel } from "./recall-types.js";

const label = (
  caseId: string,
  path: string,
  startLine: number,
  extra: Partial<RecallLabel> = {},
): RecallLabel => ({
  caseId,
  family: "test",
  path,
  truth: "pos",
  kind: "credential-secret",
  span: { startLine, endLine: startLine },
  expectedBy: ["oss"],
  format: "ts",
  encoding: "utf8",
  placement: "inline",
  ...extra,
});

const found = (
  path: string,
  line: number,
  detectors: readonly string[],
  extra: Partial<ObservedFinding> = {},
): ObservedFinding => ({
  paths: [path],
  kind: "credential-secret",
  detectors,
  span: { startLine: line, endLine: line },
  ...extra,
});

const labels: readonly RecallLabel[] = [
  label("L1", "a.ts", 1, { expectedBy: ["oss", "pi"] }),
  label("L2", "b.ts", 2, { expectedBy: ["oss"] }),
  label("L3", "c.ts", 3, { kind: "person-name", expectedBy: ["pi"] }),
  label("L4", "d.md", 1, { kind: "personal-data", expectedBy: ["pi"] }),
  label("N1", "e.ts", 5, {
    truth: "hard-neg",
    kind: "internal-domain",
    expectedBy: [],
  }),
];

const findings: readonly ObservedFinding[] = [
  found("a.ts", 1, ["oss"]),
  found("a.ts", 1, ["pi"]),
  found("c.ts", 3, ["oss", "pi"], { kind: "person-name" }),
  found("e.ts", 5, ["oss"], { kind: "internal-domain" }),
  found("clean.ts", 1, ["oss"]),
  found("a.ts", 1, ["oss"]),
  found("d.md", 1, ["pi"], { kind: "person-name" }),
  { paths: ["a.ts"], kind: "credential-secret", detectors: ["oss"] },
];

const input = { labels, cleanPaths: ["clean.ts"], findings };

describe("computeRecallReport", () => {
  const report = computeRecallReport(input);
  const oss = report.streams.oss;
  const pi = report.streams.pi;
  const merged = report.streams.merged;

  it("counts the labels", () => {
    expect(report.labels).toEqual({ positive: 4, hardNeg: 1, cleanFiles: 1 });
  });

  it("scores the oss stream per kind and in total", () => {
    expect(oss?.byKind["credential-secret"]).toEqual({
      tp: 1,
      fn: 1,
      fp: 1,
      recall: 0.5,
      precision: 0.5,
    });
    expect(oss?.byKind["person-name"]).toMatchObject({ tp: 1, fn: 0, fp: 0 });
    expect(oss?.byKind["personal-data"]).toMatchObject({ tp: 0, fn: 1, fp: 0 });
    expect(oss?.byKind["internal-domain"]).toMatchObject({
      tp: 0,
      fn: 0,
      fp: 1,
    });
    expect(oss?.total).toEqual({
      tp: 2,
      fn: 2,
      fp: 2,
      recall: 0.5,
      precision: 0.5,
    });
    expect(oss?.duplicates).toBe(1);
    expect(oss?.unlocated).toBe(1);
  });

  it("reports hard-negative hits, false positives in clean files and the FP list", () => {
    expect(oss?.hardNeg).toEqual({ total: 1, hit: 1, rate: 1 });
    expect(oss?.falsePositivesInClean).toBe(1);
    expect(oss?.falsePositives).toEqual([
      "clean.ts:1:credential-secret",
      "e.ts:5:internal-domain",
    ]);
    expect(pi?.hardNeg).toEqual({ total: 1, hit: 0, rate: 0 });
  });

  it("scores the contract recall against expectedBy only", () => {
    expect(oss?.contract.total).toEqual({ expected: 2, found: 1, recall: 0.5 });
    expect(oss?.contract.byKind["credential-secret"]).toEqual({
      expected: 2,
      found: 1,
      recall: 0.5,
    });
    expect(oss?.contractMissed).toEqual(["L2"]);
    expect(oss?.missed).toEqual(["L2", "L4"]);
    expect(pi?.contract.total).toEqual({
      expected: 3,
      found: 2,
      recall: 0.6667,
    });
  });

  it("selects streams by detectors[] and merges everything", () => {
    expect(pi?.total).toMatchObject({ tp: 2, fn: 2, fp: 1 });
    expect(merged?.total).toMatchObject({ tp: 2, fn: 2, fp: 3 });
    expect(merged?.duplicates).toBe(2);
    expect(merged?.contract.total).toEqual({
      expected: 4,
      found: 2,
      recall: 0.5,
    });
  });

  it("scores the category level separately", () => {
    expect(pi?.byCategory.personal).toMatchObject({ tp: 2, fn: 0, fp: 0 });
    expect(pi?.byCategory.credentials).toMatchObject({ tp: 1, fn: 1, fp: 0 });
  });

  it("computes only the requested streams", () => {
    const only = computeRecallReport({ ...input, streams: ["oss"] });
    expect(Object.keys(only.streams)).toEqual(["oss"]);
  });

  it("leaves ratios undefined when the denominator is zero", () => {
    const empty = computeRecallReport({
      labels: [],
      cleanPaths: [],
      findings: [],
    });
    expect(empty.streams.oss?.total).toEqual({
      tp: 0,
      fn: 0,
      fp: 0,
      recall: null,
      precision: null,
    });
  });
});

describe("recall report rendering", () => {
  const report = computeRecallReport(input);

  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((dir) => removeTempDir(dir)));
  });

  it("is byte-identical for shuffled input and has sorted keys", () => {
    const shuffled = computeRecallReport({
      labels: [...labels].reverse(),
      cleanPaths: ["clean.ts"],
      findings: [...findings].reverse(),
    });
    expect(reportJson(shuffled)).toBe(reportJson(report));
    const keysSorted = (value: unknown): boolean =>
      typeof value !== "object" || value === null
        ? true
        : Array.isArray(value)
          ? value.every(keysSorted)
          : Object.keys(value).join() ===
              [...Object.keys(value)].sort().join() &&
            Object.values(value).every(keysSorted);
    expect(keysSorted(JSON.parse(reportJson(report)))).toBe(true);
    expect(reportJson(report).endsWith("\n")).toBe(true);
  });

  it("renders a markdown table per stream", () => {
    const markdown = reportMarkdown(report);
    expect(markdown).toContain("### oss");
    expect(markdown).toContain("### pi");
    expect(markdown).toContain("### merged");
    expect(markdown).toMatch(
      /\| credential-secret \| 1 \| 1 \| 1 \| 0\.5 \| 0\.5 \|/,
    );
    expect(markdown).toContain("hard-negatives hit: 1/1");
  });

  it("writes recall-report.json", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codescan-e2e-recall-report-"));
    dirs.push(dir);
    const path = await writeRecallReport(dir, report);
    expect(path).toBe(join(dir, "recall-report.json"));
    expect(await readFile(path, "utf8")).toBe(reportJson(report));
  });
});

describe("oracle over the generated corpus", () => {
  const corpus = buildRecallCorpus(RECALL_DEFAULT_SEED);
  const oracle: ObservedFinding[] = corpus.labels
    .filter((row) => row.truth === "pos")
    .map((row) => ({
      paths: [row.path],
      kind: row.kind,
      detectors:
        row.expectedBy.length === 2 ? ["oss", "pi"] : [...row.expectedBy],
      span: row.span,
    }));
  const cleanPaths = corpus.files
    .filter((file) => file.clean)
    .map((file) => file.path);

  it("a detector that reports exactly the labels scores 1.0 and finds no false positive", () => {
    const report = computeRecallReport({
      labels: corpus.labels,
      cleanPaths,
      findings: oracle,
    });
    const merged = report.streams.merged;
    expect(merged?.total.recall).toBe(1);
    expect(merged?.total.precision).toBe(1);
    expect(merged?.falsePositives).toEqual([]);
    expect(merged?.hardNeg.hit).toBe(0);
    expect(report.streams.oss?.contract.total.recall).toBe(1);
    expect(report.streams.pi?.contract.total.recall).toBe(1);
  });

  it("flags a finding planted in a clean file", () => {
    const planted: ObservedFinding = {
      paths: [cleanPaths[0] ?? ""],
      kind: "credential-secret",
      detectors: ["oss"],
      span: { startLine: 2, endLine: 2 },
    };
    const report = computeRecallReport({
      labels: corpus.labels,
      cleanPaths,
      findings: [...oracle, planted],
    });
    expect(report.streams.oss?.falsePositivesInClean).toBe(1);
  });
});

describe("missedLabelLines", () => {
  it("lists missed positives of one kind as caseId path:line, without excerpts", () => {
    const rows: readonly RecallLabel[] = [
      label("D2", "z.ts", 9, { kind: "internal-domain" }),
      label("D1", "a.ts", 4, { kind: "internal-domain" }),
      label("D3", "b.ts", 1, { kind: "internal-domain" }),
      label("C1", "c.ts", 2),
      label("N1", "e.ts", 5, { truth: "hard-neg", kind: "internal-domain" }),
    ];
    expect(
      missedLabelLines(rows, ["D1", "D2", "C1", "N1"], "internal-domain"),
    ).toEqual(["D1 a.ts:4", "D2 z.ts:9"]);
    expect(missedLabelLines(rows, [], "internal-domain")).toEqual([]);
  });
});
