/** Client-side mask-window highlighter: the server never sees the value,
 * so the unmasked window is found locally by matching the mask's edges.
 * Code points throughout (`Array.from`), matching `maskSecret` — an astral
 * edge char must not split a surrogate pair. Zero or several candidates
 * mean no highlight: only the finding line itself is marked then. */

interface MaskWindow {
  readonly start: number;
  readonly end: number;
}

/** Visible edge chars on each side of a long-value mask (`maskSecret`):
 * 1 or 2 anchor the search. A width-0 mask (`… [N]`) shows no character of
 * the value, so it anchors nothing — matching empty edges would accept any
 * window of the line. */
const MIN_EDGE_POINTS = 1;
const MAX_EDGE_POINTS = 2;
const ELLIPSIS = "…";

const LENGTH_SUFFIX_PATTERN = / \[(\d+)\]$/;

const startsWith = (
  text: readonly string[],
  at: number,
  edge: readonly string[],
): boolean => edge.every((point, offset) => text[at + offset] === point);

/** Parse `HH…TT [N]` (one or two edge points each side) into edges plus
 * length; anything else — including the edge-less `… [N]` — is unusable. */
const parseMask = (
  excerpt: string,
): {
  readonly head: string;
  readonly tail: string;
  readonly length: number;
} | null => {
  const suffix = LENGTH_SUFFIX_PATTERN.exec(excerpt);
  if (suffix?.[1] === undefined) {
    return null;
  }
  const core = Array.from(excerpt.slice(0, suffix.index));
  const edge = (core.length - 1) / 2;
  if (
    !Number.isInteger(edge) ||
    edge < MIN_EDGE_POINTS ||
    edge > MAX_EDGE_POINTS ||
    core[edge] !== ELLIPSIS
  ) {
    return null;
  }
  return {
    head: core.slice(0, edge).join(""),
    tail: core.slice(edge + 1).join(""),
    length: Number(suffix[1]),
  };
};

/** Code-point starts of every N-point window with the mask's edges. */
const collectStarts = (
  mask: { readonly length: number },
  text: readonly string[],
  head: readonly string[],
  tail: readonly string[],
): number[] => {
  const starts: number[] = [];
  // eslint-disable-next-line no-restricted-syntax -- forward scan cursor
  for (let at = 0; at + mask.length <= text.length; at += 1) {
    const tailAt = at + mask.length - tail.length;
    if (startsWith(text, at, head) && startsWith(text, tailAt, tail)) {
      starts.push(at);
    }
  }
  return starts;
};

/** Code-point offsets of every N-point window with the mask's head
 * and tail: zero, one or many — the caller tells absence apart from
 * ambiguity, so a crowded line never hides its extra candidates. */
const allMaskWindows = (excerpt: string, line: string): MaskWindow[] => {
  const mask = parseMask(excerpt);
  if (
    mask === null ||
    !Number.isSafeInteger(mask.length) ||
    mask.length === 0
  ) {
    return [];
  }
  const text = Array.from(line);
  const head = Array.from(mask.head);
  const tail = Array.from(mask.tail);
  if (mask.length < head.length + tail.length || mask.length > text.length) {
    return [];
  }
  return collectStarts(mask, text, head, tail).map((start) => ({
    start,
    end: start + mask.length,
  }));
};

/** Code-point offsets of the unique N-point window with the mask's
 * head and tail, or null when there is none or more than one. */
export const findMaskWindow = (
  excerpt: string,
  line: string,
): MaskWindow | null => {
  const [only, second] = allMaskWindows(excerpt, line);
  if (only === undefined || second !== undefined) {
    return null;
  }
  return only;
};

/** Short values stay fully hidden even with a loaded window. */
const SHORT_VALUE_LIMIT = 8;

/** Unique found value for the Found line: exactly one mask window across
 * the finding span lines, searched per line so a multiline span never joins
 * lines. Null when absent, ambiguous, short, or without a span. */ export const extractFoundValue =
  (
    excerpt: string,
    response: {
      readonly lines: readonly { readonly n: number; readonly text: string }[];
    },
    span: { readonly startLine: number; readonly endLine: number } | undefined,
  ): string | null => {
    if (span === undefined) {
      return null;
    }
    const mask = parseMask(excerpt);
    if (
      mask === null ||
      !Number.isSafeInteger(mask.length) ||
      mask.length <= SHORT_VALUE_LIMIT
    ) {
      return null;
    }
    const inSpan = response.lines.filter(
      (line) => line.n >= span.startLine && line.n <= span.endLine,
    );
    if (inSpan.length === 0) {
      return null;
    }
    const values: string[] = [];
    for (const line of inSpan) {
      const points = Array.from(line.text);
      for (const window of allMaskWindows(excerpt, line.text)) {
        values.push(points.slice(window.start, window.end).join(""));
      }
    }
    return values.length === 1 && values[0] !== undefined ? values[0] : null;
  };
