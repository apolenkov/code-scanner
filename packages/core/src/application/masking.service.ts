// Excerpt masking (spec finding-model: "excerpt masking", design D9):
// by default the value does not appear in the report — only edge
// characters, an ellipsis and the length. `--reveal` keeps the original.

/** Values up to this length show no edges at all — only an ellipsis:
 * on a 5–8-char value two visible edges would reveal most of it. */
const SHORT_VALUE_MAX_LENGTH = 8;
/** How many characters stay visible at each edge of a long value. */
const EDGE_CHARS = 2;
const MASK_ELLIPSIS = "…";

/**
 * Masks a value: "ab…yz [N]" — the first/last two characters plus the
 * length. Values of length ≤ 8 are masked entirely to the ellipsis:
 * showing edges would reveal nearly the whole value.
 */
export const maskSecret = (value: string): string => {
  // Iterate code points, not UTF-16 units: emoji/astral characters at the
  // edges must not produce a broken surrogate in the report, and [N]
  // counts characters, not units.
  const chars = [...value];
  return chars.length <= SHORT_VALUE_MAX_LENGTH
    ? MASK_ELLIPSIS
    : `${chars.slice(0, EDGE_CHARS).join("")}${MASK_ELLIPSIS}${chars.slice(-EDGE_CHARS).join("")} [${chars.length}]`;
};

/**
 * Central masking point: `reveal` (the `--reveal` flag) keeps the value
 * as is, otherwise {@link maskSecret} applies.
 */
export const maskExcerpt = (value: string, reveal: boolean): string =>
  reveal ? value : maskSecret(value);
