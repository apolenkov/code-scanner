/** Shared wire predicates for the dashboard's structural guards.
 * Split from api-guards.ts so the route-guard file stays in lint budget. */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isString = (value: unknown): value is string =>
  typeof value === "string";
// NaN/Infinity pass typeof but would poison every downstream comparison.
export const isNumber = (value: unknown): value is number =>
  Number.isFinite(value);
/** Counts cannot be negative, fractional or outside integer precision. */
export const isCount = (value: unknown): value is number =>
  isNumber(value) && Number.isSafeInteger(value) && value >= 0;
export const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";

export const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every(isString);

export const isArrayOf = <T>(
  value: unknown,
  isItem: (item: unknown) => item is T,
): value is readonly T[] => Array.isArray(value) && value.every(isItem);

/** An optional wire field: absent is fine, present must match. */
export const opt = (value: unknown, is: (v: unknown) => boolean): boolean =>
  value === undefined || is(value);
