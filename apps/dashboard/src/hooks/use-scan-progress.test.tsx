import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import { makeScanDetail } from "../test-utils/fixtures.js";
import type { StreamHandlers } from "./use-scan-progress.js";
import { useScanProgress } from "./use-scan-progress.js";

const POLL_MS = 2000;

interface FakeStream {
  readonly handlers: StreamHandlers;
  readonly closed: boolean;
}

const makeStreamFactory = () => {
  const streams: FakeStream[] = [];
  const factory = (_scanId: string, handlers: StreamHandlers) => {
    const stream: FakeStream = { handlers, closed: false };
    streams.push(stream);
    return () => {
      stream.handlers.onProgress = () => undefined;
      stream.handlers.onDone = () => undefined;
    };
  };
  return { factory, streams };
};

const makeApi = (detail = makeScanDetail({ status: "running" })) =>
  ({
    scan: vi.fn<DashboardApi["scan"]>().mockResolvedValue(detail),
  }) as unknown as DashboardApi;

describe("useScanProgress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("streams progress events in sse mode", () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi();
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    expect(result.current.mode).toBe("sse");
    act(() => {
      streams[0]?.handlers.onProgress({
        done: 40,
        total: 100,
        perStream: {},
        phase: { name: "scan groups" },
        at: Date.parse("2026-09-22T23:10:00Z"),
      });
    });
    expect(result.current.progress?.done).toBe(40);
    expect(result.current.phases.at(-1)?.name).toBe("scan groups");
  });

  it("stops on the terminal done event", () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi();
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    act(() => {
      streams[0]?.handlers.onDone({
        status: "stopped-deadline",
        at: Date.parse("2026-09-23T07:00:00Z"),
      });
    });
    expect(result.current.terminal?.status).toBe("stopped-deadline");
  });

  it("starts a new scan with fresh state and polls after its SSE fails", async () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi(
      makeScanDetail({
        id: "s2",
        status: "running",
        progress: { done: 5, total: 20 },
      }),
    );
    const { result, rerender } = renderHook(
      (scanId: string) => useScanProgress(scanId, { api, openStream: factory }),
      { initialProps: "s1", reactStrictMode: true },
    );
    act(() => {
      const handlers = streams.at(-1)?.handlers;
      handlers?.onProgress({
        done: 18,
        total: 20,
        perStream: {},
        phase: { name: "old scan" },
        at: 1000,
      });
      handlers?.onDone({ status: "completed", at: 2000 });
    });
    expect(result.current.terminal?.status).toBe("completed");

    rerender("s2");
    expect(result.current.progress).toBeNull();
    expect(result.current.terminal).toBeNull();
    expect(result.current.phases).toEqual([]);
    expect(result.current.etaSamples).toEqual([]);
    expect(result.current.mode).toBe("sse");
    act(() => streams.at(-1)?.handlers.onError());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.progress?.done).toBe(5);
    expect(api.scan).toHaveBeenCalledWith("s2");
    expect(result.current.terminal).toBeNull();
  });

  it("ignores events already queued by a closed scan subscription", () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi();
    const { result, rerender } = renderHook(
      (scanId: string) => useScanProgress(scanId, { api, openStream: factory }),
      { initialProps: "s1", reactStrictMode: true },
    );
    const old = { ...streams.at(-1)?.handlers };
    rerender("s2");
    act(() => {
      streams.at(-1)?.handlers.onProgress({
        done: 2,
        total: 10,
        perStream: {},
        phase: { name: "new scan" },
        at: 2000,
      });
      old.onProgress?.({
        done: 90,
        total: 100,
        perStream: {},
        phase: { name: "old scan" },
        at: 3000,
      });
      old.onDone?.({ status: "completed", at: 3000 });
      old.onError?.();
    });
    expect(result.current.progress?.done).toBe(2);
    expect(result.current.phases.map((phase) => phase.name)).toEqual([
      "new scan",
    ]);
    expect(result.current.terminal).toBeNull();
    expect(result.current.mode).toBe("sse");
  });

  it("ignores old scan events delivered before passive subscription cleanup", () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi();
    const late: { handlers?: StreamHandlers } = {};
    const { result, rerender } = renderHook(
      (scanId: string) => {
        const progress = useScanProgress(scanId, { api, openStream: factory });
        useLayoutEffect(() => {
          if (scanId !== "s2") return;
          late.handlers?.onProgress({
            done: 90,
            total: 100,
            perStream: {},
            phase: { name: "old scan" },
            at: 3000,
          });
          late.handlers?.onDone({ status: "completed", at: 3000 });
          late.handlers?.onError();
        }, [scanId]);
        return progress;
      },
      { initialProps: "s1", reactStrictMode: true },
    );
    const old = streams.at(-1);
    if (old === undefined) throw new Error("expected active stream");
    late.handlers = { ...old.handlers };
    rerender("s2");
    expect(result.current.progress).toBeNull();
    expect(result.current.phases).toEqual([]);
    expect(result.current.terminal).toBeNull();
    expect(result.current.mode).toBe("sse");
    expect(api.scan).not.toHaveBeenCalled();
  });

  it("falls back to polling when the stream errors", async () => {
    const { factory, streams } = makeStreamFactory();
    const detail = makeScanDetail({
      status: "running",
      progress: { done: 55, total: 100 },
      coverage: { oss: { checked: 55, skipped: 0, errors: 0 } },
    });
    const api = makeApi(detail);
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    act(() => {
      streams[0]?.handlers.onError();
    });
    expect(result.current.mode).toBe("poll");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(api.scan).toHaveBeenCalledWith("s1");
    expect(result.current.progress?.done).toBe(55);
    expect(result.current.progress?.perStream.oss?.checked).toBe(55);
  });

  it("stops polling on a terminal scan status", async () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi(
      makeScanDetail({ status: "completed", progress: { done: 9, total: 9 } }),
    );
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    act(() => {
      streams[0]?.handlers.onError();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(result.current.terminal?.status).toBe("completed");
    const calls = vi.mocked(api.scan).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    });
    expect(vi.mocked(api.scan).mock.calls).toHaveLength(calls);
  });

  it("treats a running scan with a dead lease as terminal", async () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi(
      makeScanDetail({
        status: "running",
        interrupted: true,
        activeJob: null,
      }),
    );
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    act(() => {
      streams[0]?.handlers.onError();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(result.current.terminal).not.toBeNull();
    const calls = vi.mocked(api.scan).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    });
    expect(vi.mocked(api.scan).mock.calls).toHaveLength(calls);
  });

  it("keeps polling a terminal scan while an add-stream job is active", async () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi();
    vi.mocked(api.scan)
      .mockResolvedValueOnce(
        makeScanDetail({
          status: "stopped-deadline",
          activeJob: {
            done: 20,
            total: 100,
            perStream: { agw: { checked: 20, skipped: 0, errors: 0 } },
            phase: { name: "add-stream agw" },
            at: Date.parse("2026-09-23T07:10:00Z"),
          },
        }),
      )
      .mockResolvedValueOnce(
        makeScanDetail({ status: "stopped-deadline", activeJob: null }),
      );
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    act(() => streams[0]?.handlers.onError());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.terminal).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    expect(result.current.terminal?.status).toBe("stopped-deadline");
  });
});

describe("useScanProgress ETA samples", () => {
  it("accumulates progress measurements for the ETA window", () => {
    const { factory, streams } = makeStreamFactory();
    const api = makeApi();
    const { result } = renderHook(() =>
      useScanProgress("s1", {
        api,
        openStream: factory,
        pollIntervalMs: POLL_MS,
      }),
    );
    act(() => {
      streams[0]?.handlers.onProgress({
        done: 10,
        total: 100,
        perStream: {},
        phase: { name: "scan" },
        at: 1000,
      });
      streams[0]?.handlers.onProgress({
        done: 20,
        total: 100,
        perStream: {},
        phase: { name: "scan" },
        at: 11_000,
      });
    });
    expect(result.current.etaSamples).toEqual([
      { at: 1000, done: 10 },
      { at: 11_000, done: 20 },
    ]);
  });
});

describe("useScanProgress over EventSource", () => {
  class FakeEventSource {
    static readonly instances: FakeEventSource[] = [];
    onerror: (() => void) | null = null;
    closed = false;
    readonly listeners = new Map<string, (event: MessageEvent) => void>();
    constructor(readonly url: string) {
      FakeEventSource.instances.push(this);
    }
    addEventListener(type: string, listener: (event: MessageEvent) => void) {
      this.listeners.set(type, listener);
    }
    close() {
      this.closed = true;
    }
    emit(type: string, data: unknown) {
      this.listeners.get(type)?.(
        new MessageEvent(type, { data: JSON.stringify(data) }),
      );
    }
  }

  const open = () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const hook = renderHook(() =>
      useScanProgress("s1", { api: makeApi(), pollIntervalMs: POLL_MS }),
    );
    const source = FakeEventSource.instances.at(-1);
    if (source === undefined) throw new Error("no EventSource was opened");
    return { hook, source };
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("applies a valid progress payload", () => {
    const { hook, source } = open();
    const progress = {
      done: 1,
      total: 2,
      perStream: {},
      phase: { name: "scan" },
      at: 5,
    };
    act(() => source.emit("progress", progress));
    expect(hook.result.current.progress).toEqual(progress);
    expect(hook.result.current.mode).toBe("sse");
  });

  it("falls back to polling on a malformed progress payload", () => {
    const { hook, source } = open();
    act(() => source.emit("progress", { done: "x" }));
    expect(hook.result.current.progress).toBeNull();
    expect(hook.result.current.mode).toBe("poll");
    expect(source.closed).toBe(true);
  });

  it("falls back to polling on a malformed done payload", () => {
    const { hook, source } = open();
    act(() => source.emit("done", { status: 3 }));
    expect(hook.result.current.terminal).toBeNull();
    expect(hook.result.current.mode).toBe("poll");
  });
});
