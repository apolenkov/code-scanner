import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNow } from "./use-now.js";

const testCase1 = (): void => {
  const nowFn = vi.fn(() => 1_000_000);
  const { result } = renderHook(() => useNow(30_000, nowFn));
  expect(result.current).toBe(1_000_000);
  nowFn.mockReturnValue(1_060_000);
  act(() => {
    vi.advanceTimersByTime(30_000);
  });
  expect(result.current).toBe(1_060_000);
  expect(nowFn.mock.calls.length).toBeGreaterThan(1);
};

const testCase2 = (): void => {
  const nowFn = vi.fn(() => 1_000_000);
  const { unmount } = renderHook(() => useNow(30_000, nowFn));
  const calls = nowFn.mock.calls.length;
  unmount();
  act(() => {
    vi.advanceTimersByTime(120_000);
  });
  expect(nowFn.mock.calls).toHaveLength(calls);
};

const testCase3 = (): void => {
  const nowFn = vi.fn(() => 1_000_000);
  const { result } = renderHook(() => useNow(undefined, nowFn));
  const initialCalls = nowFn.mock.calls.length;
  act(() => {
    vi.advanceTimersByTime(29_999);
  });
  expect(nowFn.mock.calls).toHaveLength(initialCalls);
  nowFn.mockReturnValue(1_030_000);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(result.current).toBe(1_030_000);
};

const testCase4 = (): void => {
  const { result, rerender } = renderHook(() => useNow());
  const start = result.current;
  // Progress events re-render the panel every few seconds; the default
  // clock must not restart the interval on each render.
  Array.from({ length: 15 }, () => 0).forEach(() => {
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    rerender();
  });
  expect(result.current - start).toBeGreaterThanOrEqual(120_000);
};

describe("useNow", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("returns the clock value and ticks on the interval", testCase1);

  it("stops ticking after unmount", testCase2);

  it("ticks every 30 seconds by default", testCase3);

  it("keeps ticking when the host re-renders more often than the interval", testCase4);
});
