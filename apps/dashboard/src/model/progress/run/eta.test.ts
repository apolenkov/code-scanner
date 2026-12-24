import { describe, expect, it } from "vitest";

import { estimateEta } from "./eta.js";

const testCase1 = (): void => {
  expect(estimateEta([], 100)).toBeNull();
};

const testCase2 = (): void => {
  expect(estimateEta([sample(1000, 10)], 100)).toBeNull();
};

const testCase3 = (): void => {
  expect(estimateEta([sample(1000, 10), sample(2000, 10)], 100)).toBeNull();
};

const testCase4 = (): void => {
  expect(estimateEta([sample(1000, 90), sample(2000, 100)], 100)).toBeNull();
};

const testCase5 = (): void => {
  expect(estimateEta([sample(1000, 10), sample(61_000, 20)], 0)).toBeNull();
};

const testCase6 = (): void => {
  // 10 files in 10 s -> 1 file/s; 80 files left -> 80 s.
  const remaining = estimateEta([sample(0, 10), sample(10_000, 20)], 100);
  expect(remaining).toBe(80_000);
};

const testCase7 = (): void => {
  const samples = [sample(1_000_000, 10), sample(1_010_000, 20)];
  expect(estimateEta(samples, 100, 1_010_000)).not.toBeNull();
  expect(estimateEta(samples, 100, 1_090_000)).toBeNull();
};

const sample = (at: number, done: number) => ({ at, done });

describe("estimateEta empty and finished windows", () => {
  it("returns null for an empty window", testCase1);

  it("returns null for a single sample", testCase2);

  it("returns null when the speed is zero", testCase3);
});

describe("estimateEta invalid totals", () => {
  it("returns null when done reaches total", testCase4);

  it("returns null when the total is unknown", testCase5);
});

describe("estimateEta estimates", () => {
  it("estimates the remaining time from the window speed", testCase6);

  it("hides the estimate once the newest sample is older than the window", testCase7);
});
