// Excerpt masking (spec finding-model: "excerpt masking", design D9):
// by default the value does not appear in the report — only edge
// characters, an ellipsis and the length. `--reveal` keeps the original.
// The number of visible edge characters is a setting (design: configurable
// mask edge): 0, 1 or 2, two by default.

/** Values up to this length show no edges at all — only an ellipsis:
 * on a 5–8-char value two visible edges would reveal most of it. */
const SHORT_VALUE_MAX_LENGTH = 8;
const MASK_ELLIPSIS = "…";

/** Visible characters at each edge of a long value. Never above the
 * default: a setting may hide more, only `--reveal` shows more. */
export type MaskEdge = 0 | 1 | 2;

/** The historical width: `ab…yz [N]`. */
export const DEFAULT_MASK_EDGE: MaskEdge = 2;

export const isMaskEdge = (value: unknown): value is MaskEdge =>
  value === 0 || value === 1 || value === 2;

/**
 * Masks a value: "ab…yz [N]" — the first/last `edge` characters plus the
 * length (edge 0: "… [N]"). Values of length ≤ 8 are masked entirely to the
 * ellipsis at any width: showing edges would reveal nearly the whole value.
 */
export const maskSecret = (value: string, edge: MaskEdge = DEFAULT_MASK_EDGE): string => {
  // Iterate code points, not UTF-16 units: emoji/astral characters at the
  // edges must not produce a broken surrogate in the report, and [N]
  // counts characters, not units.
  const chars = Array.from(value);
  return chars.length <= SHORT_VALUE_MAX_LENGTH
    ? MASK_ELLIPSIS
    : `${chars.slice(0, edge).join("")}${MASK_ELLIPSIS}${chars.slice(chars.length - edge).join("")} [${String(chars.length)}]`;
};

/**
 * Central masking point: `reveal` (the `--reveal` flag) keeps the value
 * as is, otherwise {@link maskSecret} applies at the given edge width.
 */
export const maskExcerpt = (
  value: string,
  reveal: boolean,
  edge: MaskEdge = DEFAULT_MASK_EDGE,
): string => (reveal ? value : maskSecret(value, edge));
