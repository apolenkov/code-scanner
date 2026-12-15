/** 1-based line number for a char offset (binary search over line starts). */
export type LineRange = readonly [number, number];

export const lineAt = (
  starts: readonly number[],
  offset: number,
  [low, high]: LineRange = [0, starts.length],
): number => {
  if (low >= high) return low;
  const middle = Math.floor((low + high) / 2);
  return (starts[middle] ?? Number.POSITIVE_INFINITY) <= offset
    ? lineAt(starts, offset, [middle + 1, high])
    : lineAt(starts, offset, [low, middle]);
};
