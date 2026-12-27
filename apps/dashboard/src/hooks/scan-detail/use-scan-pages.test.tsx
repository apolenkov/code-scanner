import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { createHttpApi } from "../../api/http-api/http-api.js";
import type { ScanListPage } from "../../api/types.js";
import { makeScanSummary } from "../../test-utils/fixtures.js";
import { useScanPages } from "./use-scan-pages.js";

const testCase1 = async (): Promise<void> => {
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a1"], 2))
    .mockResolvedValueOnce(page(["a2"], 2));
  const api = { listScans } as unknown as DashboardApi;
  const { result } = renderPages(api, "repo-a");

  await waitFor(() => {
    expect(scanIds(result)).toEqual(["a1"]);
  });
  act(() => {
    result.current.loadMore();
  });
  await waitFor(() => {
    expect(scanIds(result)).toEqual(["a1", "a2"]);
  });
};

const testCase2 = async (): Promise<void> => {
  const stale = Promise.withResolvers<ScanListPage>();
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a1"], 3))
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValue(page(["b1"], 1));
  const api = { listScans } as unknown as DashboardApi;
  const { result, rerender } = renderPages(api, "repo-a");

  await waitFor(() => {
    expect(scanIds(result)).toEqual(["a1"]);
  });
  act(() => {
    result.current.loadMore();
  });
  rerender({ repoFilter: "repo-b" });
  await waitFor(() => {
    expect(scanIds(result)).toEqual(["b1"]);
  });

  await act(async () => {
    stale.resolve(page(["a2"], 3));
    await Promise.resolve();
  });
  expect(scanIds(result)).toEqual(["b1"]);
};

const testCase3 = async (): Promise<void> => {
  const staleA = Promise.withResolvers<ScanListPage>();
  const freshA = Promise.withResolvers<ScanListPage>();
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockReturnValueOnce(staleA.promise)
    .mockResolvedValueOnce(page(["b1"], 1))
    .mockReturnValueOnce(freshA.promise);
  const api = { listScans } as unknown as DashboardApi;
  const { result, rerender } = renderPages(api, "repo-a");

  rerender({ repoFilter: "repo-b" });
  await waitFor(() => {
    expect(scanIds(result)).toEqual(["b1"]);
  });
  rerender({ repoFilter: "repo-a" });

  // The deferred response was fetched under the first visit to repo-a —
  // resolving it must not displace the in-flight reload of the second.
  await act(async () => {
    staleA.resolve(page(["a1-stale"], 7));
    await Promise.resolve();
  });
  expect(result.current.loading).toBe(true);
  expect(scanIds(result)).toEqual([]);

  await act(async () => {
    freshA.resolve(page(["a2"], 1));
    await Promise.resolve();
  });
  expect(scanIds(result)).toEqual(["a2"]);
  expect(result.current.total).toBe(1);
};

const testCase4 = async (): Promise<void> => {
  const stalePage = Promise.withResolvers<ScanListPage>();
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a1"], 3))
    .mockReturnValueOnce(stalePage.promise)
    .mockResolvedValueOnce(page(["b1"], 1))
    .mockResolvedValueOnce(page(["a2"], 3));
  const api = { listScans } as unknown as DashboardApi;
  const { result, rerender } = renderPages(api, "repo-a");

  await waitFor(() => {
    expect(scanIds(result)).toEqual(["a1"]);
  });
  act(() => {
    result.current.loadMore();
  });
  rerender({ repoFilter: "repo-b" });
  await waitFor(() => {
    expect(scanIds(result)).toEqual(["b1"]);
  });
  rerender({ repoFilter: "repo-a" });
  await waitFor(() => {
    expect(scanIds(result)).toEqual(["a2"]);
  });

  await act(async () => {
    stalePage.resolve(page(["a1-late"], 3));
    await Promise.resolve();
  });
  expect(scanIds(result)).toEqual(["a2"]);
};

const expectScanIds = (
  result: ReturnType<typeof renderPages>["result"],
  ids: readonly string[],
): Promise<void> =>
  waitFor(() => {
    expect(scanIds(result)).toEqual(ids);
  });

const testCase5 = async (): Promise<void> => {
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a1"], 2))
    .mockRejectedValueOnce(new Error("boom"))
    .mockResolvedValueOnce(page(["a1"], 2))
    .mockResolvedValueOnce(page(["a2"], 2));
  const api = { listScans } as unknown as DashboardApi;
  const { result } = renderPages(api, "repo-a");

  await expectScanIds(result, ["a1"]);
  act(() => {
    result.current.loadMore();
  });
  await waitFor(() => {
    expect(result.current.error?.message).toBe("boom");
  });
  expect(result.current.hasMore).toBe(false);

  act(() => {
    result.current.retry();
  });
  await expectScanIds(result, ["a1"]);
  expect(result.current.error).toBeUndefined();
  act(() => {
    result.current.loadMore();
  });
  await expectScanIds(result, ["a1", "a2"]);
};

const testCase6 = async (): Promise<void> => {
  const stalePage = Promise.withResolvers<ScanListPage>();
  const firstB = Promise.withResolvers<ScanListPage>();
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a1"], 3))
    .mockReturnValueOnce(firstB.promise)
    .mockReturnValueOnce(stalePage.promise);
  const api = { listScans } as unknown as DashboardApi;
  const { result, rerender } = renderPages(api, "repo-a");

  await waitFor(() => {
    expect(scanIds(result)).toEqual(["a1"]);
  });
  const staleLoadMore = result.current.loadMore;
  rerender({ repoFilter: "repo-b" });

  // A sentinel holding the previous render's loadMore fires while the
  // new filter's first page is still in flight — the repo guard inside
  // that closure still sees repo-a, so only the request epoch can stop it.
  act(() => {
    staleLoadMore();
  });
  expect(result.current.loadingMore).toBe(false);

  await act(async () => {
    stalePage.resolve(page(["a2"], 3));
    await Promise.resolve();
  });
  await act(async () => {
    firstB.resolve(page(["b1"], 1));
    await Promise.resolve();
  });
  expect(scanIds(result)).toEqual(["b1"]);
  expect(result.current.loadingMore).toBe(false);
};

const page = (ids: readonly string[], total: number): ScanListPage => ({
  scans: ids.map((id) => makeScanSummary({ id })),
  total,
});

const renderPages = (api: DashboardApi, repo: string) =>
  renderHook(({ repoFilter }: { readonly repoFilter: string }) => useScanPages(api, repoFilter), {
    initialProps: { repoFilter: repo },
  });

const scanIds = (result: { current: { scans: readonly { id: string }[] } }): readonly string[] =>
  result.current.scans.map((scan) => scan.id);

const apiWithListScans = (listScans: DashboardApi["listScans"]): DashboardApi => ({
  ...createHttpApi(() => Promise.reject(new Error("unexpected HTTP request"))),
  listScans,
});

const overlappingPages = async (): Promise<void> => {
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a2", "a1"], 4))
    .mockResolvedValueOnce(page(["a1", "a0"], 5))
    .mockResolvedValueOnce(page(["a00"], 5));
  const { result } = renderPages(apiWithListScans(listScans), "repo-a");

  await expectScanIds(result, ["a2", "a1"]);
  act(() => {
    result.current.loadMore();
  });
  await expectScanIds(result, ["a2", "a1", "a0"]);
  act(() => {
    result.current.loadMore();
  });
  await expectScanIds(result, ["a2", "a1", "a0", "a00"]);
  expect(listScans.mock.calls.map(([query]) => query.offset)).toEqual([0, 2, 4]);
  expect(result.current.hasMore).toBe(false);
};

const emptyTail = async (): Promise<void> => {
  const listScans = vi
    .fn<DashboardApi["listScans"]>()
    .mockResolvedValueOnce(page(["a1"], 2))
    .mockResolvedValueOnce(page([], 2));
  const { result } = renderPages(apiWithListScans(listScans), "repo-a");

  await expectScanIds(result, ["a1"]);
  act(() => {
    result.current.loadMore();
  });
  await waitFor(() => {
    expect(result.current.hasMore).toBe(false);
  });
  act(() => {
    result.current.loadMore();
  });
  expect(listScans).toHaveBeenCalledTimes(2);
};

describe("useScanPages", () => {
  it("deduplicates moving pages and advances past every returned position", overlappingPages);

  it("stops on an empty page even if the total is stale", emptyTail);

  it("appends subsequent pages to the loaded history", testCase1);

  it("drops a late next-page response when the repo filter changed", testCase2);

  it("drops a deferred first-page response after the filter cycles A → B → A", testCase3);

  it("drops a deferred next-page response after the filter cycles A → B → A", testCase4);

  it("clears hasMore on a failed page until retry restarts the listing", testCase5);

  it("ignores a load-more dispatched by a stale render in the reset gap", testCase6);
});
