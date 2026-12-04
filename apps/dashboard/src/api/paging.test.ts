import { describe, expect, it } from "vitest";

import { fetchAllPages } from "./paging.js";

describe("fetchAllPages", () => {
  it("concatenates pages until total is reached", async () => {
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
  });

  it("stops at the row cap and reports truncation", async () => {
    const result = await fetchAllPages(
      (offset) => Promise.resolve({ items: [offset, offset + 1], total: 100 }),
      5,
    );
    expect(result.items.length).toBeLessThanOrEqual(5);
    expect(result.truncated).toBe(true);
  });

  it("stops when a page comes back empty", async () => {
    let calls = 0;
    const result = await fetchAllPages(() => {
      calls += 1;
      return Promise.resolve({ items: [], total: 10 });
    }, 100);
    expect(result.items).toEqual([]);
    expect(calls).toBe(1);
  });
});
