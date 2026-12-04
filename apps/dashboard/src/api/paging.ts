/** Offset-pagination accumulator: drains pages until `total` rows or the
 * row cap, whichever comes first. */

interface Page<T> {
  readonly items: readonly T[];
  readonly total: number;
}

interface PagedResult<T> {
  readonly items: readonly T[];
  readonly truncated: boolean;
}

export const fetchAllPages = async <T>(
  fetchPage: (offset: number) => Promise<Page<T>>,
  cap: number,
): Promise<PagedResult<T>> => {
  const go = async (offset: number, acc: T[]): Promise<PagedResult<T>> => {
    const page = await fetchPage(offset);
    // Push into the accumulator: spreading it on every page copies the whole
    // list per page (O(n^2) over the drains).
    acc.push(...page.items);
    const complete = acc.length >= page.total;
    if (page.items.length === 0 || complete || acc.length >= cap) {
      return { items: acc.slice(0, cap), truncated: !complete };
    }
    return go(offset + page.items.length, acc);
  };
  return go(0, []);
};
