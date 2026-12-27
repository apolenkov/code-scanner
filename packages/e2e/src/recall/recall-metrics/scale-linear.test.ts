// Fast scale guard: a linear pass over N entries must not turn into quadratic
// accumulator copying (the regression class behind the B2 review finding).
// The check compares growth between two sizes instead of absolute time, so a
// slow machine does not make it flaky: linear growth is ~4x for 4x entries,
// copying the placed array per entry grows ~16x.

import { performance } from "node:perf_hooks";

import { describe, expect, it } from "vitest";

import { zipStore } from "../recall-corpus/recall-zip.js";

const SMALL_COUNT = 4000;
const LARGE_COUNT = 16_000;
const WARMUP_COUNT = 1000;
const ROUNDS = 25;
const MAX_GROWTH = 8;
const MIN_DIVISOR = 0.01;

interface Entry {
  readonly name: string;
  readonly data: Buffer;
}

const entriesOf = (count: number): readonly Entry[] =>
  Array.from({ length: count }, (_, index) => ({
    name: `dir-${String(index % 100)}/file-${String(index)}.txt`,
    data: Buffer.from(`payload-${String(index)}\n`),
  }));

const timedZip = (entries: readonly Entry[]): number => {
  const started = performance.now();
  zipStore(entries);
  return performance.now() - started;
};

// The sizes take turns, so a busy moment on the machine cannot hit only one of them.
const fastestZips = (small: readonly Entry[], large: readonly Entry[]) => {
  const rounds = Array.from({ length: ROUNDS }, () => [timedZip(small), timedZip(large)] as const);
  return {
    small: Math.min(...rounds.map(([time]) => time)),
    large: Math.min(...rounds.map(([, time]) => time)),
  };
};

const zipGrowthTest = (): void => {
  it("keeps zipStore growth linear in the number of entries", () => {
    const smallEntries = entriesOf(SMALL_COUNT);
    const largeEntries = entriesOf(LARGE_COUNT);
    zipStore(entriesOf(WARMUP_COUNT));
    const { small, large } = fastestZips(smallEntries, largeEntries);
    const growth = large / Math.max(small, MIN_DIVISOR);
    expect(
      growth,
      `growth ${growth.toFixed(2)} (small ${small.toFixed(2)} ms, large ${large.toFixed(2)} ms)`,
    ).toBeLessThan(MAX_GROWTH);
  });
};

describe("linear scale", () => {
  zipGrowthTest();
});
