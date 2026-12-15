import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import type { ContextResponse } from "../../api/types.js";
import { type ContextSession, useFindingContext } from "./use-finding-context.js";

const body = (first: string): ContextResponse => ({
  hit: { start: 433, end: 433 },
  hitLine: 433,
  fileSha: "a".repeat(64),
  lines: [{ n: 433, text: first, truncated: false }],
});

const deferred = () => Promise.withResolvers<ContextResponse>();

const storageSession = (): ContextSession => ({
  get: (key: string) => {
    const raw = window.localStorage.getItem(key);
    return raw === null ? undefined : (JSON.parse(raw) as ContextResponse);
  },
  put: (key: string, value: ContextResponse) => {
    window.localStorage.setItem(key, JSON.stringify(value));
  },
});

const orderedApi = (
  first: PromiseWithResolvers<ContextResponse>,
  second: PromiseWithResolvers<ContextResponse>,
  log: (entry: string) => void,
): DashboardApi =>
  ({
    context: vi
      .fn<DashboardApi["context"]>()
      .mockImplementationOnce(() => {
        log("first-start");
        return first.promise.then((value) => {
          log("first-end");
          return value;
        });
      })
      .mockImplementationOnce(() => {
        log("second-start");
        return second.promise.then((value) => {
          log("second-end");
          return value;
        });
      }),
  }) as unknown as DashboardApi;

const testCase1 = async (): Promise<void> => {
  const api = {
    context: vi.fn(() => Promise.resolve(body("hello"))),
  } as unknown as DashboardApi;
  const { result } = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/CONTEXT.md", line: 433 }),
  );
  expect(result.current.status).toBe("idle");
  act(() => {
    result.current.load();
  });
  expect(result.current.status).toBe("loading");
  await waitFor(() => expect(result.current.status).toBe("loaded"));
  expect(result.current.data?.lines[0]?.text).toBe("hello");
  act(() => {
    result.current.reset();
  });
  expect(result.current.status).toBe("idle");
  expect(result.current.data).toBeUndefined();
};

const testCase2 = async (): Promise<void> => {
  const first = deferred();
  const api = {
    context: vi
      .fn<DashboardApi["context"]>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(body("second")),
  } as unknown as DashboardApi;
  const { result } = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/CONTEXT.md", line: 433 }),
  );
  act(() => {
    result.current.load();
  });
  // Let the first request leave the queue: reset/reload must race an
  // in-flight request, not a queued run that never starts.
  await waitFor(() => expect(api.context).toHaveBeenCalledTimes(1));
  act(() => {
    result.current.reset();
  });
  act(() => {
    result.current.load();
  });
  first.resolve(body("stale"));
  await waitFor(() => expect(result.current.status).toBe("loaded"));
  expect(result.current.data?.lines[0]?.text).toBe("second");
};

const testCase3 = async (): Promise<void> => {
  vi.useFakeTimers();
  try {
    const gate = deferred();
    const api = {
      context: vi.fn(() => gate.promise),
    } as unknown as DashboardApi;
    const { result } = renderHook(() =>
      useFindingContext({ api, scanId: "s1", path: "docs/CONTEXT.md", line: 433 }),
    );
    act(() => {
      result.current.load();
    });
    expect(result.current.status).toBe("loading");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    vi.useRealTimers();
    gate.resolve(body("slow"));
    await waitFor(() => expect(result.current.status).toBe("loaded"));
    expect(result.current.data?.lines[0]?.text).toBe("slow");
  } finally {
    vi.useRealTimers();
  }
};

const testCase4 = async (): Promise<void> => {
  const hanging = deferred();
  const api = {
    context: vi
      .fn<DashboardApi["context"]>()
      .mockReturnValueOnce(hanging.promise)
      .mockResolvedValueOnce(body("second")),
  } as unknown as DashboardApi;
  const { result } = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/CONTEXT.md", line: 433 }),
  );
  act(() => {
    result.current.load();
  });
  // The first request must be in flight before the second load
  // invalidates it; a queued run that never starts sends nothing.
  await waitFor(() => expect(api.context).toHaveBeenCalledTimes(1));
  act(() => {
    result.current.load();
  });
  hanging.resolve(body("stale"));
  await waitFor(() => expect(result.current.status).toBe("loaded"));
  expect(result.current.data?.lines[0]?.text).toBe("second");
};

const testCase5 = async (): Promise<void> => {
  const api = {
    context: vi.fn(() => Promise.reject(new Error("boom"))),
  } as unknown as DashboardApi;
  const { result } = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/CONTEXT.md", line: 433 }),
  );
  act(() => {
    result.current.load();
  });
  await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.error?.message).toBe("boom");
};

const testCase6 = async (): Promise<void> => {
  const context = vi.fn(() => Promise.resolve(body("hello")));
  const api = { context } as unknown as DashboardApi;
  const session = storageSession();
  const { result } = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/CONTEXT.md", line: 433, session }),
  );
  act(() => {
    result.current.load();
  });
  await waitFor(() => expect(result.current.status).toBe("loaded"));
  expect(context).toHaveBeenCalledTimes(1);
  act(() => {
    result.current.reset();
  });
  expect(result.current.status).toBe("idle");
  act(() => {
    result.current.load();
  });
  await waitFor(() => expect(result.current.status).toBe("loaded"));
  expect(context).toHaveBeenCalledTimes(1);
  expect(result.current.data?.lines[0]?.text).toBe("hello");
};

const testCase7 = async (): Promise<void> => {
  const first = deferred();
  const api = {
    context: vi
      .fn<DashboardApi["context"]>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(body("second")),
  } as unknown as DashboardApi;
  const hookA = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/A.md", line: 1 }),
  );
  const hookB = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/B.md", line: 2 }),
  );
  act(() => hookA.result.current.load());
  act(() => hookB.result.current.load());
  expect(hookB.result.current.status).toBe("loading");
  act(() => hookB.result.current.reset());
  expect(hookB.result.current.status).toBe("idle");
  act(() => first.resolve(body("one")));
  await waitFor(() => expect(hookA.result.current.status).toBe("loaded"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(api.context).toHaveBeenCalledTimes(1);
  expect(hookB.result.current.status).toBe("idle");
  expect(hookB.result.current.data).toBeUndefined();
};

const testCase8 = async (): Promise<void> => {
  const log = vi.fn<(entry: string) => void>();
  const first = deferred();
  const second = deferred();
  const api = orderedApi(first, second, log);
  const firstHook = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/A.md", line: 1 }),
  );
  const secondHook = renderHook(() =>
    useFindingContext({ api, scanId: "s1", path: "docs/B.md", line: 2 }),
  );
  act(() => {
    firstHook.result.current.load();
    secondHook.result.current.load();
  });
  await waitFor(() => expect(log).toHaveBeenCalledWith("first-start"));
  expect(log).not.toHaveBeenCalledWith("second-start");
  act(() => first.resolve(body("one")));
  await waitFor(() => expect(secondHook.result.current.status).toBe("loading"));
  expect(log).toHaveBeenCalledWith("second-start");
  act(() => second.resolve(body("two")));
  await waitFor(() => expect(firstHook.result.current.status).toBe("loaded"));
  await waitFor(() => expect(secondHook.result.current.status).toBe("loaded"));
  expect(log.mock.calls.map(([entry]) => entry)).toEqual([
    "first-start",
    "first-end",
    "second-start",
    "second-end",
  ]);
};

describe("useFindingContext", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.useRealTimers();
  });

  it("loads the window and resets it from memory", testCase1);

  it("ignores a stale response after reset", testCase2);

  it("loads a slow response that arrives after 10s", testCase3);

  it("ignores a hanging request when loading again", testCase4);

  it("reports a failed request as an error", testCase5);

  it("restores a session window without a second request", testCase6);

  it("drops a queued request when its card closes first", testCase7);

  it("runs two loads one at a time", testCase8);
});
