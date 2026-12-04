import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNow } from "./use-now.js";

describe("useNow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the clock value and ticks on the interval", () => {
    let tick = 1_000_000;
    const nowFn = vi.fn(() => tick);
    const { result } = renderHook(() => useNow(30_000, nowFn));
    expect(result.current).toBe(1_000_000);
    tick = 1_060_000;
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(result.current).toBe(1_060_000);
    expect(nowFn.mock.calls.length).toBeGreaterThan(1);
  });

  it("stops ticking after unmount", () => {
    const nowFn = vi.fn(() => 1_000_000);
    const { unmount } = renderHook(() => useNow(30_000, nowFn));
    const calls = nowFn.mock.calls.length;
    unmount();
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(nowFn.mock.calls).toHaveLength(calls);
  });

  it("ticks every 30 seconds by default", () => {
    let tick = 1_000_000;
    const nowFn = vi.fn(() => tick);
    const { result } = renderHook(() => useNow(undefined, nowFn));
    const initialCalls = nowFn.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(29_999);
    });
    expect(nowFn.mock.calls).toHaveLength(initialCalls);
    tick = 1_030_000;
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(1_030_000);
  });

  it("keeps ticking when the host re-renders more often than the interval", () => {
    const { result, rerender } = renderHook(() => useNow());
    const start = result.current;
    // Progress events re-render the panel every few seconds; the default
    // clock must not restart the interval on each render.
    for (let elapsed = 0; elapsed < 150_000; elapsed += 10_000) {
      act(() => {
        vi.advanceTimersByTime(10_000);
      });
      rerender();
    }
    expect(result.current - start).toBeGreaterThanOrEqual(120_000);
  });
});
