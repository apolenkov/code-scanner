// Surrogate-safe cut positions for UTF-16 text — the shared rule for the
// chunker of the agw stream. A chunk boundary must never split
// a surrogate pair: half a pair is not a valid character, and a service
// may reject or garble it.

const HIGH_SURROGATE_MIN = 0xd8_00;
const HIGH_SURROGATE_MAX = 0xdb_ff;
const LOW_SURROGATE_MIN = 0xdc_00;
const LOW_SURROGATE_MAX = 0xdf_ff;

const isHighSurrogate = (unit: number): boolean =>
  unit >= HIGH_SURROGATE_MIN && unit <= HIGH_SURROGATE_MAX;
const isLowSurrogate = (unit: number): boolean =>
  unit >= LOW_SURROGATE_MIN && unit <= LOW_SURROGATE_MAX;

/** A start boundary pulled back one code unit when it would land on the
 * low half of a surrogate pair — the pair stays inside the chunk. Never
 * moves below `base`. */
export const safeStart = (text: string, start: number, base: number): number =>
  start > base &&
  isLowSurrogate(text.charCodeAt(start)) &&
  isHighSurrogate(text.charCodeAt(start - 1))
    ? start - 1
    : start;

/** An end boundary pulled back one code unit when it would split a
 * surrogate pair; the next safe range covers the whole pair, possibly
 * starting exactly where the prior range ends. Never moves below `start`. */
export const safeEnd = (text: string, end: number, start: number): number =>
  end > start &&
  isHighSurrogate(text.charCodeAt(end - 1)) &&
  isLowSurrogate(text.charCodeAt(end))
    ? end - 1
    : end;
