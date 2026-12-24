// Seeded PRNG for the recall corpus: every planted value is assembled from
// descriptors at run time, so no secret-shaped literal exists in the sources.

import { createHash } from "node:crypto";

export interface Rng {
  readonly int: (bound: number) => number;
  readonly pick: <T>(items: readonly T[]) => T;
  readonly str: (alphabet: string, length: number) => string;
}

const UINT32 = 0x1_00_00_00_00;
const MULBERRY_STEP = 0x6d_2b_79_f5;
const SHIFT_A = 15;
const SHIFT_B = 7;
const SHIFT_C = 14;
const OR_MASK = 61;

const valueOfState = (state: number): number => {
  const a = Math.imul(state ^ (state >>> SHIFT_A), state | 1);
  const b = a ^ (a + Math.imul(a ^ (a >>> SHIFT_B), a | OR_MASK));
  return ((b ^ (b >>> SHIFT_C)) >>> 0) / UINT32;
};

/** mulberry32 over a 32-bit state derived from `seed` (sha256 of the text). */
export const createRng = (seed: string): Rng => {
  // The seeded PRNG keeps a single 32-bit cell: Reflect.set keeps that one
  // mutation explicit instead of a mutable local binding.
  const cell = { value: createHash("sha256").update(seed).digest().readUInt32LE(0) };
  const next = (): number => {
    const state = (cell.value + MULBERRY_STEP) >>> 0;
    Reflect.set(cell, "value", state);
    return valueOfState(state);
  };
  const int = (bound: number): number => Math.floor(next() * bound);
  return {
    int,
    pick: <T>(items: readonly T[]): T => {
      const item = items[int(items.length)];
      if (item === undefined) throw new Error("pick from an empty list");
      return item;
    },
    str: (alphabet, length) =>
      Array.from({ length }, () => alphabet.charAt(int(alphabet.length))).join(""),
  };
};
