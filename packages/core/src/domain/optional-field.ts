/** Adds `key: value` only when defined — keeps absent fields distinct from
 * explicitly undefined values. */
export const withOptionalField = <K extends string, V>(
  key: K,
  value: V | undefined,
): Readonly<Partial<Record<K, V>>> => {
  if (value === undefined) {
    return {} as Partial<Record<K, V>>;
  }
  return { [key]: value } as Record<K, V>;
};
