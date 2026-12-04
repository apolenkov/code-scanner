import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { UrlState } from "../model/url-state.js";
import {
  makeApiFile,
  makeDefaultUrlState,
  makeScanDetail,
} from "../test-utils/fixtures.js";
import { useScanDetail } from "./use-scan-detail.js";

const makeApi = () =>
  ({
    scan: vi
      .fn<DashboardApi["scan"]>()
      .mockResolvedValue(makeScanDetail({ id: "s1", status: "running" })),
    findings: vi
      .fn<DashboardApi["findings"]>()
      .mockResolvedValue({ items: [], total: 0 }),
    files: vi
      .fn<DashboardApi["files"]>()
      .mockResolvedValue({ items: [], total: 0 }),
    planned: vi
      .fn<DashboardApi["planned"]>()
      .mockResolvedValue({ paths: [], truncated: false }),
    streams: vi
      .fn<DashboardApi["streams"]>()
      .mockResolvedValue({ options: [] }),
    stopScan: vi
      .fn<DashboardApi["stopScan"]>()
      .mockRejectedValue(new Error("stop refused")),
  }) as unknown as DashboardApi;

describe("useScanDetail add dialog", () => {
  it("derives the dialog state from the ?add= URL parameter", async () => {
    const api = makeApi();
    let url = makeDefaultUrlState();
    const setUrl = vi.fn((patch: Partial<UrlState>) => {
      url = { ...url, ...patch };
    });
    const { result, rerender } = renderHook(() =>
      useScanDetail({ api, scanId: "s1", url, setUrl }),
    );
    await waitFor(() =>
      expect(result.current.scanResource.loading).toBe(false),
    );
    expect(result.current.addDialogOpen).toBe(false);

    act(() => {
      result.current.openAddDialog();
    });
    rerender();
    expect(result.current.addDialogOpen).toBe(true);

    // Browser Back drops `?add=` — the dialog must follow the URL rather
    // than keeping its own copy of the state.
    url = { ...url, add: null };
    rerender();
    expect(result.current.addDialogOpen).toBe(false);
  });
});

describe("useScanDetail stop", () => {
  afterEach(() => vi.restoreAllMocks());
  it("allows Stop for a new job after stopping the previous job", async () => {
    const api = makeApi();
    vi.mocked(api.stopScan).mockResolvedValue({ status: "stopping" });
    const { result } = renderHook(
      () =>
        useScanDetail({
          api,
          scanId: "s1",
          url: makeDefaultUrlState(),
          setUrl: vi.fn(),
        }),
      { reactStrictMode: true },
    );
    await waitFor(() =>
      expect(result.current.scanResource.loading).toBe(false),
    );
    act(() => {
      result.current.stopRequest.stop("header");
    });
    await waitFor(() => expect(api.stopScan).toHaveBeenCalledTimes(1));
    expect(result.current.stopRequest.sent).toBe(true);
    act(() => {
      result.current.markJobStarted(42);
    });
    expect(result.current.stopRequest.sent).toBe(false);
    expect(result.current.stopRequest.error).toBeUndefined();
    act(() => {
      result.current.stopRequest.stop("panel");
    });
    await waitFor(() => expect(api.stopScan).toHaveBeenCalledTimes(2));
    expect(result.current.stopRequest.sent).toBe(true);
  });

  it("ignores a previous job's Stop failure after a new job starts", async () => {
    const api = makeApi();
    const old = Promise.withResolvers<{ readonly status: "stopping" }>();
    vi.mocked(api.stopScan)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue({ status: "stopping" });
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await waitFor(() =>
      expect(result.current.scanResource.loading).toBe(false),
    );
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
  });
  it("surfaces a failed Stop request instead of swallowing it", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = makeApi();
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await waitFor(() =>
      expect(result.current.scanResource.loading).toBe(false),
    );
    act(() => {
      result.current.stopRequest.stop("header");
    });
    await waitFor(() =>
      expect(result.current.stopRequest.error?.message).toBe("stop refused"),
    );
    expect(result.current.stopRequest.errorSource).toBe("header");
  });
});

describe("useScanDetail export", () => {
  it("clears the previous artefact path when a new export starts", async () => {
    const second =
      Promise.withResolvers<
        Awaited<ReturnType<DashboardApi["exportReport"]>>
      >();
    const exportReport = vi
      .fn<DashboardApi["exportReport"]>()
      .mockResolvedValueOnce({ outDir: "/out/first" } as Awaited<
        ReturnType<DashboardApi["exportReport"]>
      >)
      .mockReturnValueOnce(second.promise);
    const api = { ...makeApi(), exportReport } as unknown as DashboardApi;
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    act(() => {
      result.current.exportCurrent();
    });
    await waitFor(() => expect(result.current.exportPath).toBe("/out/first"));
    act(() => {
      result.current.exportCurrent();
    });
    // The second export is still running: the first path must not linger.
    expect(result.current.exporting).toBe(true);
    expect(result.current.exportPath).toBeNull();
    act(() => {
      second.resolve({ outDir: "/out/second" } as Awaited<
        ReturnType<DashboardApi["exportReport"]>
      >);
    });
    await waitFor(() => expect(result.current.exportPath).toBe("/out/second"));
  });
});

describe("useScanDetail live catalog", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reloads files every 5 s while the scan is live", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.catalogResource.loading).toBe(false);
    expect(result.current.showLive).toBe(true);
    const initial = vi.mocked(api.files).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(vi.mocked(api.files).mock.calls).toHaveLength(initial + 2);
  });

  it("keeps a single request in flight across ticks", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    const gate = Promise.withResolvers<{ items: []; total: number }>();
    vi.mocked(api.files).mockReturnValue(gate.promise);
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // The first load never settles: later ticks must not stack requests.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(vi.mocked(api.files).mock.calls).toHaveLength(1);
    await act(async () => {
      gate.resolve({ items: [], total: 0 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.catalogResource.loading).toBe(false);
  });

  it("publishes slow catalog responses while live ticks continue", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    const first =
      Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
    const second =
      Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
    vi.mocked(api.files)
      .mockReturnValueOnce(first.promise)
      .mockReturnValue(second.promise);
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await act(async () => {
      first.resolve({
        items: [makeApiFile({ path: "src/first.ts" })],
        total: 1,
      });
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.catalogResource.loading).toBe(false);
    expect(
      result.current.catalogResource.data?.fileRows.map((row) => row.path),
    ).toEqual(["src/first.ts"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await act(async () => {
      second.resolve({
        items: [makeApiFile({ path: "src/second.ts" })],
        total: 1,
      });
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(
      result.current.catalogResource.data?.fileRows.map((row) => row.path),
    ).toEqual(["src/second.ts"]);
  });
  it("stops polling once the scan settles", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    vi.mocked(api.scan).mockResolvedValue(
      makeScanDetail({ id: "s1", status: "completed" }),
    );
    renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const initial = vi.mocked(api.files).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(vi.mocked(api.files).mock.calls).toHaveLength(initial);
  });

  it("runs a trailing refetch when the terminal refresh lands mid-request", async () => {
    vi.useFakeTimers();
    const api = makeApi();
    const gate =
      Promise.withResolvers<Awaited<ReturnType<DashboardApi["files"]>>>();
    vi.mocked(api.files)
      .mockReturnValueOnce(gate.promise)
      .mockResolvedValue({
        items: [makeApiFile({ path: "src/final.ts" })],
        total: 1,
      });
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(vi.mocked(api.files).mock.calls).toHaveLength(1);
    // The terminal event lands while the catalog request is in flight.
    act(() => {
      result.current.refreshAfterJob();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // No stacked request: the trailing read waits on the shared promise.
    expect(vi.mocked(api.files).mock.calls).toHaveLength(1);
    await act(async () => {
      gate.resolve({ items: [], total: 0 });
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(vi.mocked(api.files).mock.calls).toHaveLength(2);
    expect(
      result.current.catalogResource.data?.fileRows.map((row) => row.path),
    ).toEqual(["src/final.ts"]);
  });

  it("reads the planned scope once per scan", async () => {
    const api = makeApi();
    vi.mocked(api.planned).mockResolvedValue({
      paths: ["src/a.ts"],
      truncated: false,
    });
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await waitFor(() =>
      expect(result.current.plannedPaths).toEqual(["src/a.ts"]),
    );
    expect(result.current.plannedTruncated).toBe(false);
    expect(vi.mocked(api.planned).mock.calls).toHaveLength(1);
  });

  it("survives a missing planned endpoint without an error", async () => {
    const api = makeApi();
    vi.mocked(api.planned).mockResolvedValue(null);
    const { result } = renderHook(() =>
      useScanDetail({
        api,
        scanId: "s1",
        url: makeDefaultUrlState(),
        setUrl: vi.fn(),
      }),
    );
    await waitFor(() =>
      expect(result.current.catalogResource.loading).toBe(false),
    );
    expect(result.current.plannedPaths).toBeUndefined();
    expect(result.current.plannedTruncated).toBe(false);
  });
});
