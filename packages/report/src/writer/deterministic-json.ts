// Deterministic JSON serialization with recursive key sorting.
import { compareStrings } from "@codescan/core";

/** Deterministic JSON serialization (spec catalog-report: "findings.json
 * machine format"): object keys are sorted in UTF-16 code-unit order, arrays
 * keep their input order (files/findings are already sorted by the
 * orchestrator). The comparator is locale-independent on purpose —
 * `localeCompare` would move the bytes with the host collation and break the
 * cross-machine byte-stability this module exists for. */
const sortValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => compareStrings(a, b))
        .map(([key, inner]) => [key, sortValue(inner)]),
    );
  }
  return value;
};

/** JSON.stringify returns undefined for undefined, a function or a symbol;
 * the lib types claim string, so the result is read through a widening
 * boundary before the fallback. */
const stringifyOrNull = (value: unknown): string => {
  const json: unknown = JSON.stringify(value, null, 2);
  return typeof json === "string" ? json : "null";
};

export const stableStringify = (value: unknown): string => `${stringifyOrNull(sortValue(value))}\n`;
