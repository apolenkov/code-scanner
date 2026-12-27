import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { makeScanDetail } from "../../test-utils/fixtures.js";
import type { StreamHandlers } from "./use-scan-progress.js";
import { useScanProgress } from "./use-scan-progress.js";

const progressOf = (done: number, at: number, phase = "scan") => ({
  done,
  total: 100,
  perStream: {},
  phase: { name: phase },
  at,
});

const testCase1 = (): void => {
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
    streams.at(0)?.handlers.onProgress(progressOf(10, 1000));
    streams.at(0)?.handlers.onProgress(progressOf(20, 11_000));
  });
  expect(result.current.etaSamples).toEqual([
    { at: 1000, done: 10 },
    { at: 11_000, done: 20 },
  ]);
};

const POLL_MS = 2000;

interface FakeStream {
  readonly handlers: StreamHandlers;
}

const makeStreamFactory = () => {
  const recorded = vi.fn<(stream: FakeStream) => void>();
  const factory = (_scanId: string, handlers: StreamHandlers) => {
    recorded({ handlers });
    return () => undefined;
  };
  return {
    factory,
    streams: {
      at: (index: number) => recorded.mock.calls.at(index)?.[0],
    },
  };
};

const makeApi = (detail = makeScanDetail({ status: "running" })) =>
  ({
    scan: vi.fn<DashboardApi["scan"]>().mockResolvedValue(detail),
  }) as unknown as DashboardApi;

type StreamFactory = (scanId: string, handlers: StreamHandlers) => () => void;

const renderProgress = (api: DashboardApi, factory: StreamFactory) =>
  renderHook(() => useScanProgress("s1", { api, openStream: factory, pollIntervalMs: POLL_MS }));

const renderProgressProps = (api: DashboardApi, factory: StreamFactory) =>
  renderHook((scanId: string) => useScanProgress(scanId, { api, openStream: factory }), {
    initialProps: "s1",
    reactStrictMode: true,
  });

interface LateHookInput {
  readonly api: DashboardApi;
  readonly factory: StreamFactory;
  readonly late: () => StreamHandlers | undefined;
}

const lateProgressHook =
  ({ api, factory, late }: LateHookInput) =>
  (scanId: string) => {
    const progress = useScanProgress(scanId, { api, openStream: factory });
    useLayoutEffect(() => {
      if (scanId !== "s2") return;
      const handlers = late();
      handlers?.onProgress(progressOf(90, 3000, "old scan"));
      handlers?.onDone({ status: "completed", at: 3000 });
      handlers?.onError();
    }, [scanId]);
    return progress;
  };

const testCase2 = (): void => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi();
  const { result } = renderProgress(api, factory);
  expect(result.current.mode).toBe("sse");
  act(() => {
    streams.at(0)?.handlers.onProgress({
      done: 40,
      total: 100,
      perStream: {},
      phase: { name: "scan groups" },
      at: Date.parse("2026-09-22T23:10:00Z"),
    });
  });
  expect(result.current.progress?.done).toBe(40);
  expect(result.current.phases.at(-1)?.name).toBe("scan groups");
};

const testCase3 = (): void => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi();
  const { result } = renderProgress(api, factory);
  act(() => {
    streams.at(0)?.handlers.onDone({
      status: "stopped-deadline",
      at: Date.parse("2026-09-23T07:00:00Z"),
    });
  });
  expect(result.current.terminal?.status).toBe("stopped-deadline");
};

const OLD_SCAN_PROGRESS = {
  done: 18,
  total: 20,
  perStream: {},
  phase: { name: "old scan" },
  at: 1000,
};

const testCase4 = async (): Promise<void> => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi(
    makeScanDetail({ id: "s2", status: "running", progress: { done: 5, total: 20 } }),
  );
  const { result, rerender } = renderProgressProps(api, factory);
  act(() => {
    const handlers = streams.at(-1)?.handlers;
    handlers?.onProgress(OLD_SCAN_PROGRESS);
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
};

const testCase5 = (): void => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi();
  const { result, rerender } = renderProgressProps(api, factory);
  const old = { ...streams.at(-1)?.handlers };
  rerender("s2");
  act(() => {
    streams.at(-1)?.handlers.onProgress(progressOf(2, 2000, "new scan"));
    old.onProgress?.(progressOf(90, 3000, "old scan"));
    old.onDone?.({ status: "completed", at: 3000 });
    old.onError?.();
  });
  expect(result.current.progress?.done).toBe(2);
  expect(result.current.phases.map((phase) => phase.name)).toEqual(["new scan"]);
  expect(result.current.terminal).toBeNull();
  expect(result.current.mode).toBe("sse");
};

const testCase6 = (): void => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi();
  const stored = vi.fn<(handlers: StreamHandlers) => void>();
  const late = () => stored.mock.calls.at(-1)?.[0];
  const { result, rerender } = renderHook(lateProgressHook({ api, factory, late }), {
    initialProps: "s1",
    reactStrictMode: true,
  });
  const old = streams.at(-1);
  if (old === undefined) throw new Error("expected active stream");
  stored({ ...old.handlers });
  rerender("s2");
  expect(result.current.progress).toBeNull();
  expect(result.current.phases).toEqual([]);
  expect(result.current.terminal).toBeNull();
  expect(result.current.mode).toBe("sse");
  expect(api.scan).not.toHaveBeenCalled();
};

const testCase7 = async (): Promise<void> => {
  const { factory, streams } = makeStreamFactory();
  const detail = makeScanDetail({
    status: "running",
    gates: { oss: { state: "skipped", errors: 0, pendingFiles: 45 } },
    progress: { done: 55, total: 100 },
    coverage: { oss: { checked: 55, skipped: 0, errors: 0 } },
  });
  const api = makeApi(detail);
  const { result } = renderProgress(api, factory);
  act(() => {
    streams.at(0)?.handlers.onError();
  });
  expect(result.current.mode).toBe("poll");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS);
  });
  expect(api.scan).toHaveBeenCalledWith("s1");
  expect(result.current.progress?.gates?.oss?.state).toBe("skipped");
  expect(result.current.progress?.done).toBe(55);
  expect(result.current.progress?.perStream.oss?.checked).toBe(55);
};

const testCase8 = async (): Promise<void> => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi(makeScanDetail({ status: "completed", progress: { done: 9, total: 9 } }));
  const { result } = renderProgress(api, factory);
  act(() => {
    streams.at(0)?.handlers.onError();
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
};

const testCase9 = async (): Promise<void> => {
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
    streams.at(0)?.handlers.onError();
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
};

const stoppedWithJob = () =>
  makeScanDetail({
    status: "stopped-deadline",
    gates: { agw: { state: "skipped", errors: 0, pendingFiles: 80 } },
    activeJob: {
      done: 20,
      total: 100,
      perStream: { agw: { checked: 20, skipped: 0, errors: 0 } },
      phase: { name: "add-stream agw" },
      at: Date.parse("2026-09-23T07:10:00Z"),
    },
  });

const testCase10 = async (): Promise<void> => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi();
  vi.mocked(api.scan)
    .mockResolvedValueOnce(stoppedWithJob())
    .mockResolvedValueOnce(makeScanDetail({ status: "stopped-deadline", activeJob: null }));
  const { result } = renderProgress(api, factory);
  act(() => streams.at(0)?.handlers.onError());
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.terminal).toBeNull();
  expect(result.current.progress?.gates?.agw?.state).toBe("skipped");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS);
  });
  expect(result.current.terminal?.status).toBe("stopped-deadline");
};

const foreignRetry = async () => {
  const { factory, streams } = makeStreamFactory();
  const api = makeApi();
  const outcome = {
    kind: "running",
    glyph: "●",
    label: "Running — gitleaks",
    headline: "● Running — gitleaks",
  } as const;
  vi.mocked(api.scan)
    .mockResolvedValueOnce(makeScanDetail({ status: "completed", activeJob: null, outcome }))
    .mockResolvedValueOnce(makeScanDetail({ status: "completed" }));
  const { result } = renderProgress(api, factory);
  act(() => streams.at(0)?.handlers.onError());
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.terminal).toBeNull();
  expect(result.current.progress?.outcome).toEqual(outcome);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS);
  });
  expect(result.current.terminal?.status).toBe("completed");
};

describe("useScanProgress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("streams progress events in sse mode", testCase2);
  it("stops on the terminal done event", testCase3);
  it("starts a new scan with fresh state and polls after its SSE fails", testCase4);
  it("ignores events already queued by a closed scan subscription", testCase5);
  it("ignores old scan events delivered before passive subscription cleanup", testCase6);
  it("falls back to polling when the stream errors", testCase7);
  it("stops polling on a terminal scan status", testCase8);
  it("treats a running scan with a dead lease as terminal", testCase9);
  it("keeps polling while a foreign retry owns a completed scan", foreignRetry);
  it("keeps polling a terminal scan while an add-stream job is active", testCase10);
});

describe("useScanProgress ETA samples", () => {
  it("accumulates progress measurements for the ETA window", testCase1);
});

interface FakeSourceInstance {
  readonly url: string;
  readonly addEventListener: (type: string, listener: (event: MessageEvent) => void) => void;
  readonly close: () => void;
  readonly closed: boolean;
  readonly emit: (type: string, data: unknown) => void;
}

const created = vi.fn<(source: FakeSourceInstance) => void>();
const FakeEventSource = function fakeEventSourceCtor(url: string): FakeSourceInstance {
  const listeners = vi.fn<(type: string, listener: (event: MessageEvent) => void) => void>();
  const close = vi.fn();
  const source: FakeSourceInstance = {
    url,
    addEventListener: (type, listener) => {
      listeners(type, listener);
    },
    close,
    get closed() {
      return close.mock.calls.length > 0;
    },
    emit: (type, data) => {
      listeners.mock.calls
        .filter(([kind]) => kind === type)
        .forEach(([, listener]) => {
          listener(new MessageEvent(type, { data: JSON.stringify(data) }));
        });
    },
  };
  created(source);
  return source;
};

const open = () => {
  vi.stubGlobal("EventSource", FakeEventSource);
  const hook = renderHook(() => useScanProgress("s1", { api: makeApi(), pollIntervalMs: POLL_MS }));
  const source = created.mock.calls.at(-1)?.[0];
  if (source === undefined) throw new Error("no EventSource was opened");
  return { hook, source };
};

const testCase11 = (): void => {
  const { hook, source } = open();
  const progress = {
    done: 1,
    total: 2,
    perStream: {},
    phase: { name: "scan" },
    at: 5,
  };
  act(() => {
    source.emit("progress", progress);
  });
  expect(hook.result.current.progress).toEqual(progress);
  expect(hook.result.current.mode).toBe("sse");
};

const testCase12 = (): void => {
  const { hook, source } = open();
  act(() => {
    source.emit("progress", { done: "x" });
  });
  expect(hook.result.current.progress).toBeNull();
  expect(hook.result.current.mode).toBe("poll");
  expect(source.closed).toBe(true);
};

const testCase13 = (): void => {
  const { hook, source } = open();
  act(() => {
    source.emit("done", { status: 3 });
  });
  expect(hook.result.current.terminal).toBeNull();
  expect(hook.result.current.mode).toBe("poll");
};

describe("useScanProgress over EventSource", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    created.mockClear();
  });

  it("applies a valid progress payload", testCase11);
  it("falls back to polling on a malformed progress payload", testCase12);
  it("falls back to polling on a malformed done payload", testCase13);
});
