import { describe, expect, it } from "vitest";

import { estimateEta } from "./eta.js";

describe("estimateEta", () => {
  it("returns null for an empty window", () => {
    expect(estimateEta([], 100)).toBeNull();
  });

  it("returns null for a single sample", () => {
    expect(estimateEta([{ at: 1000, done: 10 }], 100)).toBeNull();
  });

  it("returns null when the speed is zero", () => {
    expect(
      estimateEta(
        [
          { at: 1000, done: 10 },
          { at: 2000, done: 10 },
        ],
        100,
      ),
    ).toBeNull();
  });

  it("returns null when done reaches total", () => {
    expect(
      estimateEta(
        [
          { at: 1000, done: 90 },
          { at: 2000, done: 100 },
        ],
        100,
      ),
    ).toBeNull();
  });

  it("returns null when the total is unknown", () => {
    expect(
      estimateEta(
        [
          { at: 1000, done: 10 },
          { at: 61_000, done: 20 },
        ],
        0,
      ),
    ).toBeNull();
  });

  it("estimates the remaining time from the window speed", () => {
    // 10 files in 10 s -> 1 file/s; 80 files left -> 80 s.
    const remaining = estimateEta(
      [
        { at: 0, done: 10 },
        { at: 10_000, done: 20 },
      ],
      100,
    );
    expect(remaining).toBe(80_000);
  });

  it("hides the estimate once the newest sample is older than the window", () => {
    const samples = [
      { at: 1_000_000, done: 10 },
      { at: 1_010_000, done: 20 },
    ];
    expect(estimateEta(samples, 100, 1_010_000)).not.toBeNull();
    expect(estimateEta(samples, 100, 1_090_000)).toBeNull();
  });
});
