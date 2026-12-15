/** Escapes a literal for safe interpolation into a regular expression. */
export const escapeRegExp = (literal: string): string =>
  literal.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

// Verbatim occurrence offsets without a RegExp (a long literal needle
// overflows V8's regex source limit) and without copying the result per
// occurrence.

const offsetIterator = (haystack: string, needle: string): IterableIterator<number> => {
  const cursor = { from: 0 };
  const next = (): IteratorResult<number> => {
    const found = haystack.indexOf(needle, cursor.from);
    if (found === -1) return { done: true, value: undefined };
    cursor.from = found + 1;
    return { done: false, value: found };
  };
  const iterator: IterableIterator<number> = {
    next,
    [Symbol.iterator]: () => iterator,
  };
  return iterator;
};

/** All verbatim occurrence offsets (overlaps included), in source order. */
export const offsetsOf = (haystack: string, needle: string): readonly number[] =>
  needle.length === 0 ? [] : Array.from(offsetIterator(haystack, needle));
