import { describe, expect, it } from "vitest";

import {
  auc,
  distribution,
  histogram,
  lostFindingIds,
  sweepThresholds,
} from "./metrics.js";

describe("auc", () => {
  it("scores perfect separation as 1 and inversion as 0", () => {
    expect(auc([0.9, 0.8], [0.2, 0.1])).toBe(1);
    expect(auc([0.1, 0.2], [0.8, 0.9])).toBe(0);
  });

  it("counts ties as one half", () => {
    expect(auc([0.5], [0.5])).toBe(0.5);
  });
});

describe("distribution", () => {
  it("reports quartiles of a sorted sample", () => {
    expect(distribution([0.1, 0.2, 0.3, 0.4])).toEqual({
      count: 4,
      min: 0.1,
      p25: 0.1,
      median: 0.2,
      p75: 0.3,
      max: 0.4,
    });
  });
});

describe("histogram", () => {
  it("bins ten equal ranges over [0, 1]", () => {
    expect(histogram([0, 0.05, 0.5, 0.99, 1])).toEqual([
      2, 0, 0, 0, 0, 1, 0, 0, 0, 2,
    ]);
  });
});

describe("lostFindingIds", () => {
  it("keeps baseline ids missing from the gated run", () => {
    expect(lostFindingIds(["a", "b", "c"], ["b"])).toEqual(["a", "c"]);
  });
});

describe("sweepThresholds", () => {
  it("maps thresholds to filtered files and lost findings", () => {
    const points = sweepThresholds({
      scores: new Map([
        ["low.ts", 0.1],
        ["high.ts", 0.9],
      ]),
      findingsByPath: new Map([
        ["low.ts", ["f1"]],
        ["high.ts", ["f2"]],
      ]),
      thresholds: [0.2, 0.95],
    });
    expect(points).toEqual([
      { threshold: 0.2, filtered: 1, lostFindings: 1, lostFiles: 1 },
      { threshold: 0.95, filtered: 2, lostFindings: 2, lostFiles: 2 },
    ]);
  });
});
