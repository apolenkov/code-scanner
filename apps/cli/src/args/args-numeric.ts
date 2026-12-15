// Numeric flag parsing for the argv parser: plain decimal digits only, and
// every violation is an ArgsError so main() has one usage-error channel.

import type { MaskEdge } from "@codescan/core";
import { isMaskEdge } from "@codescan/core";

import { ArgsError } from "./args-error.js";

const CONCURRENCY_MIN = 1;
const CONCURRENCY_MAX = 128;

const err = (message: string): never => {
  throw new ArgsError(message);
};

// Plain decimal digits only: Number() would also accept "0x1F90", "1e3",
// "80.0" and padded values.
const DIGITS = /^\d+$/;
const digitsOf = (raw: string): number => (DIGITS.test(raw) ? Number(raw) : Number.NaN);

export const intFlag = (raw: string | undefined, flag: string): number | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const value = digitsOf(raw);
  return Number.isSafeInteger(value) && value > 0
    ? value
    : err(`--${flag} must be a positive integer, got "${raw}"`);
};

export interface RangeBounds {
  readonly min?: number;
  readonly max?: number;
}

/** Integer flag bounded to min..max (concurrency by default). */
export const rangeFlag = (
  raw: string | undefined,
  flag: string,
  bounds: RangeBounds = {},
): number | undefined => {
  const min = bounds.min ?? CONCURRENCY_MIN;
  const max = bounds.max ?? CONCURRENCY_MAX;
  const value = raw === undefined ? undefined : digitsOf(raw);
  return value === undefined || (value >= min && value <= max)
    ? value
    : err(`--${flag} must be in ${String(min)}..${String(max)}, got ${raw ?? ""}`);
};

/** `--mask-edge`: visible characters at each excerpt edge, 0..2. */
export const maskEdgeFlag = (raw: string | undefined): MaskEdge | undefined => {
  const value = rangeFlag(raw, "mask-edge", { min: 0, max: 2 });
  return isMaskEdge(value) ? value : undefined;
};
