import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { ContextResponse } from "../api/types.js";
import { useFindingContext } from "./use-finding-context.js";

const body = (first: string): ContextResponse => ({
  hit: { start: 433, end: 433 },
  hitLine: 433,
  fileSha: "a".repeat(64),
  lines: [{ n: 433, text: first, truncated: false }],
});

const deferred = () => {
  let resolve!: (value: ContextResponse) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<ContextResponse>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("useFindingContext", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("loads the window and resets it from memory", async () => {
    const api = {
      context: vi.fn(() => Promise.resolve(body("hello"))),
    } as unknown as DashboardApi;
    const { result } = renderHook(() =>
      useFindingContext(api, "s1", "docs/CONTEXT.md", 433),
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
  });

  it("ignores a stale response after reset", async () => {
    const first = deferred();
    const api = {
      context: vi
        .fn<DashboardApi["context"]>()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(body("second")),
    } as unknown as DashboardApi;
    const { result } = renderHook(() =>
      useFindingContext(api, "s1", "docs/CONTEXT.md", 433),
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
  });

  it("loads a slow response that arrives after 10s", async () => {
    vi.useFakeTimers();
    try {
      const gate = deferred();
      const api = {
        context: vi.fn(() => gate.promise),
      } as unknown as DashboardApi;
      const { result } = renderHook(() =>
        useFindingContext(api, "s1", "docs/CONTEXT.md", 433),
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
  });

  it("ignores a hanging request when loading again", async () => {
    const hanging = deferred();
    const api = {
      context: vi
        .fn<DashboardApi["context"]>()
        .mockReturnValueOnce(hanging.promise)
        .mockResolvedValueOnce(body("second")),
    } as unknown as DashboardApi;
    const { result } = renderHook(() =>
      useFindingContext(api, "s1", "docs/CONTEXT.md", 433),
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
  });

  it("reports a failed request as an error", async () => {
    const api = {
      context: vi.fn(() => Promise.reject(new Error("boom"))),
    } as unknown as DashboardApi;
    const { result } = renderHook(() =>
      useFindingContext(api, "s1", "docs/CONTEXT.md", 433),
    );
    act(() => {
      result.current.load();
    });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error?.message).toBe("boom");
  });

  it("restores a session window without a second request", async () => {
    const context = vi.fn(() => Promise.resolve(body("hello")));
    const api = { context } as unknown as DashboardApi;
    const session = new Map();
    const { result } = renderHook(() =>
      useFindingContext(api, "s1", "docs/CONTEXT.md", 433, session),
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
  });

  it("drops a queued request when its card closes first", async () => {
    const first = deferred();
    const api = {
      context: vi
        .fn<DashboardApi["context"]>()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValue(body("second")),
    } as unknown as DashboardApi;
    const hookA = renderHook(() =>
      useFindingContext(api, "s1", "docs/A.md", 1),
    );
    const hookB = renderHook(() =>
      useFindingContext(api, "s1", "docs/B.md", 2),
    );
    act(() => {
      hookA.result.current.load();
    });
    act(() => {
      hookB.result.current.load();
    });
    expect(hookB.result.current.status).toBe("loading");
    act(() => {
      hookB.result.current.reset();
    });
    expect(hookB.result.current.status).toBe("idle");
    act(() => {
      first.resolve(body("one"));
    });
    await waitFor(() => expect(hookA.result.current.status).toBe("loaded"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(api.context).toHaveBeenCalledTimes(1);
    expect(hookB.result.current.status).toBe("idle");
    expect(hookB.result.current.data).toBeUndefined();
  });

  it("runs two loads one at a time", async () => {
    const order: string[] = [];
    const first = deferred();
    const second = deferred();
    const api = {
      context: vi
        .fn<DashboardApi["context"]>()
        .mockImplementationOnce(() => {
          order.push("first-start");
          return first.promise.then((value) => {
            order.push("first-end");
            return value;
          });
        })
        .mockImplementationOnce(() => {
          order.push("second-start");
          return second.promise.then((value) => {
            order.push("second-end");
            return value;
          });
        }),
    } as unknown as DashboardApi;
    const firstHook = renderHook(() =>
      useFindingContext(api, "s1", "docs/A.md", 1),
    );
    const secondHook = renderHook(() =>
      useFindingContext(api, "s1", "docs/B.md", 2),
    );
    act(() => {
      firstHook.result.current.load();
      secondHook.result.current.load();
    });
    await waitFor(() => expect(order).toContain("first-start"));
    expect(order).not.toContain("second-start");
    act(() => {
      first.resolve(body("one"));
    });
    await waitFor(() =>
      expect(secondHook.result.current.status).toBe("loading"),
    );
    expect(order).toContain("second-start");
    act(() => {
      second.resolve(body("two"));
    });
    await waitFor(() => expect(firstHook.result.current.status).toBe("loaded"));
    await waitFor(() =>
      expect(secondHook.result.current.status).toBe("loaded"),
    );
    expect(order).toEqual([
      "first-start",
      "first-end",
      "second-start",
      "second-end",
    ]);
  });
});
