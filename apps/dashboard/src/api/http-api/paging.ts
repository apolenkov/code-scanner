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
  const collect = async (offset: number, accumulated: readonly T[]): Promise<PagedResult<T>> => {
    const page = await fetchPage(offset);
    const items = [...accumulated, ...page.items];
    const complete = items.length >= page.total;
    if (page.items.length === 0 || complete || items.length >= cap) {
      return { items: items.slice(0, cap), truncated: !complete || items.length > cap };
    }
    return collect(offset + page.items.length, items);
  };
  return collect(0, []);
};
