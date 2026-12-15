/** Locale-independent ordering for every deterministic sort in the scan
 * pipeline — canonical-path choice, finding/verdict ordering, stream
 * keys, config fingerprints. `localeCompare` answers differently per
 * host locale (e.g. "a" vs "Z"); UTF-16 code-unit order never moves, so ids,
 * keys and reports are identical everywhere (spec scan-orchestration:
 * determinism). */
export const compareStrings = (a: string, b: string): number => {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};

/** Copy-sorted string list in UTF-16 code-unit order — the deterministic
 * ordering idiom wherever a fingerprint or resume view sorts names. */
export const sortedStrings = (values: readonly string[]): readonly string[] =>
  [...values].sort(compareStrings);
