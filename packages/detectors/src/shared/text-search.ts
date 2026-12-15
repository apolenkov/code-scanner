/** Escapes a literal for safe interpolation into a regular expression. */
export const escapeRegExp = (literal: string): string =>
  literal.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** All substring offsets in the text (character-wise, no regex injection). */
export const offsetsOf = (haystack: string, needle: string): readonly number[] => {
  if (needle.length === 0) {
    return [];
  }
  const pattern = new RegExp(`(?=${escapeRegExp(needle)})`, "g");
  return [...haystack.matchAll(pattern)].map((found) => found.index);
};
