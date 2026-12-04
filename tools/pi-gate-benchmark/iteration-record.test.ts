import { describe, expect, it } from "vitest";

import { buildRecord } from "./iteration-record.js";
import { parseArgs } from "./measure-options.js";
import type { ReportFindings, ReportSummary } from "./product-scan.js";

const summary = (overrides: Partial<ReportSummary> = {}): ReportSummary => ({
  piCalls: 4,
  piAttempts: 4,
  piIn: 10,
  piOut: 2,
  eligible: 4,
  selected: 4,
  checked: 4,
  notSelected: 0,
  modelId: "synthetic",
  modelRevision: "revision",
  detectorVersion: "pi@1",
  ...overrides,
});

const record = (
  base: Partial<ReportSummary>,
  gated: Partial<ReportSummary> = {},
) =>
  buildRecord({
    label: "synthetic",
    productSha: "baseline",
    options: parseArgs([], "/repo"),
    prepared: {
      corpus: {
        repoDir: "/corpus",
        labelsPath: "/labels",
        commitSha: "sha",
        seed: 1,
        labels: [],
      },
      labels: [],
      ossIncluded: false,
      ossReason: "disabled",
      tracked: ["a.ts", "b.ts", "c.ts", "d.ts"],
    },
    service: {
      name: "gate",
      run: "snapshot",
      base: "synthetic",
      releaseDate: "2026-10-07",
      backend: "synthetic",
      dtype: "synthetic",
      temperature: 0,
    },
    baseSummary: summary(base),
    gatedSummary: summary({
      selected: 2,
      checked: 2,
      notSelected: 2,
      ...gated,
    }),
    baseFindings: {
      piIds: [],
      byPath: new Map(),
      pathsById: new Map(),
      notSelectedPaths: [],
    },
    gatedFindings: {
      piIds: [],
      byPath: new Map(),
      pathsById: new Map(),
      notSelectedPaths: ["a.ts", "b.ts"],
    },
    scoring: {
      scores: new Map(),
      calls: 4,
      inputTokens: 10,
      outputTokens: 2,
      errors: 0,
      unscored: [],
    },
    lostIds: [],
  });

describe("benchmark acceptance", () => {
  it.each([0, 3])(
    "rejects incomplete reference coverage checked=%i",
    (checked) => {
      expect(record({ checked }).barTaken).toBe(false);
    },
  );
  it("rejects a gated scan with uncompleted selected files", () => {
    expect(record({}, { checked: 1 }).barTaken).toBe(false);
  });
  it("rejects an empty reference measurement", () => {
    expect(record({ eligible: 0, selected: 0, checked: 0 }).barTaken).toBe(
      false,
    );
  });
  it("accepts completed empty-findings reference and completed selected coverage", () => {
    expect(record({}).barTaken).toBe(true);
    expect(
      record({}, { selected: 0, checked: 0, notSelected: 4 }).barTaken,
    ).toBe(true);
  });
});

const findings = (
  pathsById: Record<string, readonly string[]>,
  notSelectedPaths: readonly string[] = [],
): ReportFindings => {
  const byPath = new Map<string, string[]>();
  for (const [id, paths] of Object.entries(pathsById)) {
    for (const path of paths)
      byPath.set(path, [...(byPath.get(path) ?? []), id]);
  }
  return {
    piIds: Object.keys(pathsById),
    byPath,
    pathsById: new Map(Object.entries(pathsById)),
    notSelectedPaths,
  };
};

const scoredRecord = (input: {
  readonly scores: Record<string, number>;
  readonly labels: readonly { path: string; bucket: string }[];
  readonly base: ReportFindings;
  readonly gated: ReportFindings;
  readonly lostIds: readonly string[];
  readonly gatedSummary?: Partial<ReportSummary>;
}) =>
  buildRecord({
    label: "scored",
    productSha: "sha",
    options: parseArgs([], "/repo"),
    prepared: {
      corpus: {
        repoDir: "/corpus",
        labelsPath: "/labels",
        commitSha: "sha",
        seed: 1,
        labels: [
          {
            path: "s1.ts",
            bucket: "sensitive",
            category: "credentials",
            language: "ts",
            sha256: "x",
          },
          {
            path: "c1.ts",
            bucket: "clean",
            category: null,
            language: "ts",
            sha256: "x",
          },
        ],
      },
      labels: input.labels.map((row) => ({
        path: row.path,
        bucket: row.bucket as "sensitive" | "clean" | "borderline" | "oss",
        category: null,
        language: "ts" as const,
      })),
      ossIncluded: true,
      ossReason: "fetched and verified",
      tracked: ["s1.ts", "c1.ts", "b1.ts", "o1.js", "extra.ts"],
    },
    service: {
      name: "gate",
      run: "run",
      base: "base",
      releaseDate: "2026-10-07",
      backend: "backend",
      dtype: "dtype",
      temperature: 0,
    },
    baseSummary: summary({ eligible: 10, selected: 10, checked: 10 }),
    gatedSummary: summary({
      eligible: 10,
      selected: 6,
      checked: 6,
      notSelected: 4,
      ...input.gatedSummary,
    }),
    baseFindings: input.base,
    gatedFindings: input.gated,
    scoring: {
      scores: new Map(Object.entries(input.scores)),
      calls: 7,
      inputTokens: 70,
      outputTokens: 14,
      errors: 1,
      unscored: ["extra.ts"],
    },
    lostIds: input.lostIds,
  });

const LABELS = [
  { path: "s1.ts", bucket: "sensitive" },
  { path: "c1.ts", bucket: "clean" },
  { path: "b1.ts", bucket: "borderline" },
  { path: "o1.js", bucket: "oss" },
];
const SCORES = {
  "s1.ts": 0.9,
  "c1.ts": 0.1,
  "b1.ts": 0.3,
  "o1.js": 0.05,
  "unlabelled.ts": 0.7,
};

describe("iteration record attribution", () => {
  it("separates gate-caused losses from Pi variance and sorts lost ids", () => {
    const base = findings({
      f2: ["c1.ts"],
      f1: ["b1.ts", "o1.js"],
      f3: ["s1.ts"],
    });
    const gated = findings({ f3: ["s1.ts"] }, ["c1.ts", "b1.ts"]);
    const out = scoredRecord({
      scores: SCORES,
      labels: LABELS,
      base,
      gated,
      lostIds: ["f2", "f1"],
    });
    expect(out.lostIds).toEqual(["f1", "f2"]);
    // f2 sits only in a filtered file; f1 also has an unfiltered path.
    expect(out.lostInFiltered).toBe(1);
    expect(out.lostInChecked).toBe(1);
    expect(out.barTaken).toBe(false);
    expect(out.filteredShare).toBeCloseTo(0.4);
    expect(out.baselineFindings).toBe(3);
    expect(out.gatedFindings).toBe(1);
  });

  it("copies gate usage, provenance and corpus counts into the record", () => {
    const out = scoredRecord({
      scores: SCORES,
      labels: LABELS,
      base: findings({}),
      gated: findings({}),
      lostIds: [],
    });
    expect(out).toMatchObject({
      gateModel: "gate",
      gateCalls: 7,
      gateIn: 70,
      gateOut: 14,
      gateErrors: 1,
      syntheticFiles: 2,
      ossFiles: 2,
      trackedFiles: 5,
      ossIncluded: true,
      piModel: "synthetic",
      notSelected: 4,
    });
  });

  it("separates positives from negatives for AUC and buckets the distributions", () => {
    const out = scoredRecord({
      scores: SCORES,
      labels: LABELS,
      base: findings({}),
      gated: findings({}),
      lostIds: [],
    });
    // sensitive 0.9 beats clean 0.1 and borderline 0.3; oss and unlabelled are ignored.
    expect(out.aucValue).toBe(1);
    expect(out.distRows.map((row) => [row.bucket, row.count])).toEqual([
      ["sensitive", 1],
      ["clean", 1],
      ["borderline", 1],
      ["oss", 1],
    ]);
    expect(out.sweepRows).toHaveLength(11);
    expect(out.barTaken).toBe(true);
  });

  it("falls back to the tracked-file count when the gated scan has no eligible files", () => {
    const out = scoredRecord({
      scores: SCORES,
      labels: LABELS,
      base: findings({}),
      gated: findings({}),
      lostIds: [],
      gatedSummary: { eligible: 0, selected: 0, checked: 0, notSelected: 1 },
    });
    expect(out.filteredShare).toBeCloseTo(1 / 5);
    expect(out.barTaken).toBe(false);
  });

  it("does not take the bar below the minimum filtered share", () => {
    const out = scoredRecord({
      scores: SCORES,
      labels: LABELS,
      base: findings({}),
      gated: findings({}),
      lostIds: [],
      gatedSummary: { selected: 9, checked: 9, notSelected: 1 },
    });
    expect(out.filteredShare).toBeCloseTo(0.1);
    expect(out.barTaken).toBe(false);
  });

  it("reports a missing AUC when one label class has no scores", () => {
    const out = scoredRecord({
      scores: { "c1.ts": 0.2 },
      labels: LABELS,
      base: findings({}),
      gated: findings({}),
      lostIds: [],
    });
    expect(Number.isNaN(out.aucValue)).toBe(true);
  });
});
