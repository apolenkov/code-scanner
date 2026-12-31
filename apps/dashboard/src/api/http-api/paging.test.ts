import { describe, expect, it, vi } from "vitest";

import { fetchAllPages } from "./paging.js";

const testCase1 = async (): Promise<void> => {
  const pages = new Map<number, { items: number[]; total: number }>([
    [0, { items: [1, 2], total: 5 }],
    [2, { items: [3, 4], total: 5 }],
    [4, { items: [5], total: 5 }],
  ]);
  const result = await fetchAllPages(
    (offset) => Promise.resolve(pages.get(offset) ?? { items: [], total: 5 }),
    100,
  );
  expect(result.items).toEqual([1, 2, 3, 4, 5]);
  expect(result.truncated).toBe(false);
};

const testCase2 = async (): Promise<void> => {
  const result = await fetchAllPages(
    (offset) => Promise.resolve({ items: [offset, offset + 1], total: 100 }),
    5,
  );
  expect(result.items.length).toBeLessThanOrEqual(5);
  expect(result.truncated).toBe(true);
};

const testCase3 = async (): Promise<void> => {
  const fetchPage = vi.fn(() => Promise.resolve({ items: [], total: 10 }));
  const result = await fetchAllPages(fetchPage, 100);
  expect(result.items).toEqual([]);
  expect(fetchPage).toHaveBeenCalledTimes(1);
};

describe("fetchAllPages", () => {
  it("concatenates pages until total is reached", testCase1);

  it("stops at the row cap and reports truncation", testCase2);

  it("stops when a page comes back empty", testCase3);
});

it("reports truncated when the final page crosses the row cap", async () => {
  const fetchPage = vi.fn((offset: number) =>
    Promise.resolve({ items: offset === 0 ? [1, 2, 3] : [4, 5, 6], total: 6 }),
  );
  expect(await fetchAllPages(fetchPage, 5)).toEqual({
    items: [1, 2, 3, 4, 5],
    truncated: true,
  });
  expect(fetchPage).toHaveBeenCalledTimes(2);
  expect(await fetchAllPages(fetchPage, 6)).toEqual({
    items: [1, 2, 3, 4, 5, 6],
    truncated: false,
  });
});
