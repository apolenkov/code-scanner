import { act, renderHook, waitFor } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { UrlState } from "../../model/url-state.js";
import { makeApiFile, makeDefaultUrlState, makeScanDetail } from "../../test-utils/fixtures.js";
import { useScanDetail } from "./use-scan-detail.js";

const makeApi = () =>
  ({
    scan: vi
      .fn<DashboardApi["scan"]>()
      .mockResolvedValue(makeScanDetail({ id: "s1", status: "running" })),
    findings: vi.fn<DashboardApi["findings"]>().mockResolvedValue({ items: [], total: 0 }),
    files: vi.fn<DashboardApi["files"]>().mockResolvedValue({ items: [], total: 0 }),
    planned: vi.fn<DashboardApi["planned"]>().mockResolvedValue({ paths: [], truncated: false }),
    streams: vi.fn<DashboardApi["streams"]>().mockResolvedValue({ options: [] }),
    stopScan: vi.fn<DashboardApi["stopScan"]>().mockRejectedValue(new Error("stop refused")),
  }) as unknown as DashboardApi;

const renderDetail = (api: DashboardApi, strict = false) =>
  renderHook(
    () =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    strict ? { reactStrictMode: true } : undefined,
  );

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const useDetailWithUrl = (api: DashboardApi) => {
  const [url, setUrlState] = useState<UrlState>(() => makeDefaultUrlState());
  const setUrl = useCallback((patch: Partial<UrlState>) => {
    setUrlState((current) => ({ ...current, ...patch }));
  }, []);
  const back = useCallback(() => {
    setUrlState((current) => ({ ...current, add: null }));
  }, []);
  return { detail: useScanDetail({ api, scanId: "s1", url, setUrl }), back };
};

const testCase1 = async (): Promise<void> => {
  const api = makeApi();
  const { result } = renderHook(() => useDetailWithUrl(api));
  await waitFor(() => {
    expect(result.current.detail.scanResource.loading).toBe(false);
  });
  expect(result.current.detail.addDialogOpen).toBe(false);
  act(() => {
    result.current.detail.openAddDialog();
  });
  expect(result.current.detail.addDialogOpen).toBe(true);
  // Browser Back drops `?add=` — the dialog must follow the URL rather
  // than keeping its own copy of the state.
  act(() => {
    result.current.back();
  });
  expect(result.current.detail.addDialogOpen).toBe(false);
};

const testCase2 = async (): Promise<void> => {
  const second = Promise.withResolvers<Awaited<ReturnType<DashboardApi["exportReport"]>>>();
  const exportReport = vi
    .fn<DashboardApi["exportReport"]>()
    .mockResolvedValueOnce({ outDir: "/out/first" } as Awaited<
      ReturnType<DashboardApi["exportReport"]>
    >)
    .mockReturnValueOnce(second.promise);
  const api = { ...makeApi(), exportReport } as unknown as DashboardApi;
  const { result } = renderDetail(api);
  act(() => {
    result.current.exportCurrent();
  });
  await waitFor(() => {
    expect(result.current.exportPath).toBe("/out/first");
  });
  act(() => {
    result.current.exportCurrent();
  });
  // The second export is still running: the first path must not linger.
  expect(result.current.exporting).toBe(true);
  expect(result.current.exportPath).toBeNull();
  act(() => {
    second.resolve({ outDir: "/out/second" } as Awaited<ReturnType<DashboardApi["exportReport"]>>);
  });
  await waitFor(() => {
    expect(result.current.exportPath).toBe("/out/second");
  });
};

const testCase3 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.stopScan).mockResolvedValue({ status: "stopping" });
  const { result } = renderDetail(api, true);
  await waitFor(() => {
    expect(result.current.scanResource.loading).toBe(false);
  });
  act(() => {
    result.current.stopRequest.stop("header");
  });
  await waitFor(() => {
    expect(api.stopScan).toHaveBeenCalledTimes(1);
  });
  expect(result.current.stopRequest.sent).toBe(true);
  act(() => {
    result.current.markJobStarted(42);
  });
  expect(result.current.stopRequest.sent).toBe(false);
  expect(result.current.stopRequest.error).toBeUndefined();
  act(() => {
    result.current.stopRequest.stop("panel");
  });
  await waitFor(() => {
    expect(api.stopScan).toHaveBeenCalledTimes(2);
  });
  expect(result.current.stopRequest.sent).toBe(true);
};

const testCase4 = async (): Promise<void> => {
  const api = makeApi();
  const old = Promise.withResolvers<{ readonly status: "stopping" }>();
  vi.mocked(api.stopScan)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValue({ status: "stopping" });
  const { result } = renderDetail(api);
  await waitFor(() => {
    expect(result.current.scanResource.loading).toBe(false);
  });
  act(() => {
    result.current.stopRequest.stop("header");
    result.current.markJobStarted(43);
  });
  act(() => {
    result.current.stopRequest.stop("panel");
  });
  await act(async () => {
    old.reject(new Error("old job refused"));
    await Promise.resolve();
  });
  expect(result.current.stopRequest.error).toBeUndefined();
  expect(result.current.stopRequest.errorSource).toBeUndefined();
  expect(result.current.stopRequest.sent).toBe(true);
  expect(api.stopScan).toHaveBeenCalledTimes(2);
};

const testCase5 = async (): Promise<void> => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const api = makeApi();
  const { result } = renderDetail(api);
  await waitFor(() => {
    expect(result.current.scanResource.loading).toBe(false);
  });
  act(() => {
    result.current.stopRequest.stop("header");
  });
  await waitFor(() => {
    expect(result.current.stopRequest.error?.message).toBe("stop refused");
  });
  expect(result.current.stopRequest.errorSource).toBe("header");
};

const testCase6 = async (): Promise<void> => {
  vi.useFakeTimers();
  const api = makeApi();
  const { result } = renderDetail(api);
  await advance(0);
  expect(result.current.catalogResource.loading).toBe(false);
  expect(result.current.showLive).toBe(true);
  const initial = vi.mocked(api.files).mock.calls.length;
  await advance(5000);
  await advance(5000);
  expect(vi.mocked(api.files).mock.calls).toHaveLength(initial + 2);
};

const testCase7 = async (): Promise<void> => {
  vi.useFakeTimers();
  const api = makeApi();
  const gate = Promise.withResolvers<{ items: []; total: number }>();
  vi.mocked(api.files).mockReturnValue(gate.promise);
  const { result } = renderDetail(api);
  await advance(0);
  // The first load never settles: later ticks must not stack requests.
  await advance(20_000);
  expect(vi.mocked(api.files).mock.calls).toHaveLength(1);
  await act(async () => {
    gate.resolve({ items: [], total: 0 });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(result.current.catalogResource.loading).toBe(false);
};

const testCase8 = async (): Promise<void> => {
  vi.useFakeTimers();
  const api = makeApi();
  const first = Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
  const second = Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
  vi.mocked(api.files).mockReturnValueOnce(first.promise).mockReturnValue(second.promise);
  const { result } = renderDetail(api);
  await advance(0);
  await advance(5000);
  await act(async () => {
    first.resolve({ items: [makeApiFile({ path: "src/first.ts" })], total: 1 });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(result.current.catalogResource.loading).toBe(false);
  expect(result.current.catalogResource.data?.fileRows.map((row) => row.path)).toEqual([
    "src/first.ts",
  ]);
  await advance(5000);
  await act(async () => {
    second.resolve({ items: [makeApiFile({ path: "src/second.ts" })], total: 1 });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(result.current.catalogResource.data?.fileRows.map((row) => row.path)).toEqual([
    "src/second.ts",
  ]);
};

const testCase9 = async (): Promise<void> => {
  vi.useFakeTimers();
  const api = makeApi();
  vi.mocked(api.scan).mockResolvedValue(makeScanDetail({ id: "s1", status: "completed" }));
  renderDetail(api);
  await advance(0);
  const initial = vi.mocked(api.files).mock.calls.length;
  await advance(15_000);
  expect(vi.mocked(api.files).mock.calls).toHaveLength(initial);
};

const testCase10 = async (): Promise<void> => {
  vi.useFakeTimers();
  const api = makeApi();
  const gate = Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
  vi.mocked(api.files)
    .mockReturnValueOnce(gate.promise)
    .mockResolvedValue({ items: [makeApiFile({ path: "src/final.ts" })], total: 1 });
  const { result } = renderDetail(api);
  await advance(0);
  expect(vi.mocked(api.files).mock.calls).toHaveLength(1);
  // The terminal event lands while the catalog request is in flight.
  act(() => {
    result.current.refreshAfterJob();
  });
  await advance(0);
  // No stacked request: the trailing read waits on the shared promise.
  expect(vi.mocked(api.files).mock.calls).toHaveLength(1);
  await act(async () => {
    gate.resolve({ items: [], total: 0 });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(vi.mocked(api.files).mock.calls).toHaveLength(2);
  expect(result.current.catalogResource.data?.fileRows.map((row) => row.path)).toEqual([
    "src/final.ts",
  ]);
};

const testCase11 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.planned).mockResolvedValue({ paths: ["src/a.ts"], truncated: false });
  const { result } = renderDetail(api);
  await waitFor(() => {
    expect(result.current.plannedPaths).toEqual(["src/a.ts"]);
  });
  expect(result.current.plannedTruncated).toBe(false);
  expect(vi.mocked(api.planned).mock.calls).toHaveLength(1);
};

const testCase12 = async (): Promise<void> => {
  const api = makeApi();
  vi.mocked(api.planned).mockResolvedValue(null);
  const { result } = renderDetail(api);
  await waitFor(() => {
    expect(result.current.catalogResource.loading).toBe(false);
  });
  expect(result.current.plannedPaths).toBeUndefined();
  expect(result.current.plannedTruncated).toBe(false);
};

describe("useScanDetail add dialog", () => {
  it("derives the dialog state from the ?add= URL parameter", testCase1);
});

describe("useScanDetail stop", () => {
  afterEach(() => vi.restoreAllMocks());
  it("allows Stop for a new job after stopping the previous job", testCase3);

  it("ignores a previous job's Stop failure after a new job starts", testCase4);

  it("surfaces a failed Stop request instead of swallowing it", testCase5);
});

describe("useScanDetail export", () => {
  it("clears the previous artefact path when a new export starts", testCase2);
});

const refreshActiveJob = async () => {
  vi.useFakeTimers();
  const api = makeApi();
  const settled = makeScanDetail({ id: "s1", status: "completed" });
  const active = { done: 0, total: 0, perStream: {}, phase: { name: "preflight" }, at: 6 };
  vi.mocked(api.scan)
    .mockResolvedValueOnce({ ...settled, activeJob: active })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...settled, activeJob: { ...active, at: 7 } })
    .mockResolvedValue(settled);
  const { result } = renderDetail(api);
  await advance(0);
  expect(result.current.showLive).toBe(true);
  await advance(2000);
  expect(result.current.scanResource.error).toBeUndefined();
  expect(result.current.scanResource.refreshError?.message).toBe("offline");
  expect(result.current.scanResource.data?.activeJob?.at).toBe(6);
  await advance(2000);
  expect(result.current.scanResource.data?.activeJob?.at).toBe(7);
  expect(result.current.scanResource.refreshError).toBeUndefined();
  await advance(2000);
  expect(result.current.showLive).toBe(false);
  await advance(5000);
  expect(api.scan).toHaveBeenCalledTimes(4);
};

describe("useScanDetail live catalog", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("refreshes an active job until it finishes even without another event", refreshActiveJob);

  it("reloads files every 5 s while the scan is live", testCase6);

  it("keeps a single request in flight across ticks", testCase7);

  it("publishes slow catalog responses while live ticks continue", testCase8);

  it("stops polling once the scan settles", testCase9);

  it("runs a trailing refetch when the terminal refresh lands mid-request", testCase10);

  it("reads the planned scope once per scan", testCase11);

  it("survives a missing planned endpoint without an error", testCase12);
});

it("waits for the other catalog request before a trailing reload after failure", async () => {
  const api = makeApi();
  const pending = Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
  vi.mocked(api.files)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ items: [makeApiFile({ path: "src/final.ts" })], total: 1 });
  vi.mocked(api.findings).mockRejectedValueOnce(new Error("offline"));
  const { result } = renderDetail(api);
  await waitFor(() => {
    expect(api.findings).toHaveBeenCalledTimes(1);
  });
  await act(async () => {
    result.current.refreshAfterJob();
    await Promise.resolve();
  });
  expect(api.files).toHaveBeenCalledTimes(1);
  expect(api.findings).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve({ items: [], total: 0 });
    await Promise.resolve();
  });
  await waitFor(() => {
    expect(result.current.catalogResource.data?.fileRows.map((row) => row.path)).toEqual([
      "src/final.ts",
    ]);
  });
  expect(api.files).toHaveBeenCalledTimes(2);
  expect(api.findings).toHaveBeenCalledTimes(2);
});
