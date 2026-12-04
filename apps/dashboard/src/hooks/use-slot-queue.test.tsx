import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { QueueSnapshot } from "../api/types.js";
import { useSlotQueue } from "./use-slot-queue.js";

const POLL_MS = 10_000;
const snapshot: QueueSnapshot = {
  items: [],
  active: { scanId: "s1", targetDir: "/home/op/w", repoName: "w" },
};

const tick = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("useSlotQueue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads the queue on mount and every 10 seconds", async () => {
    const queue = vi.fn<DashboardApi["queue"]>().mockResolvedValue(snapshot);
    const api = { queue } as unknown as DashboardApi;
    const { result } = renderHook(() => useSlotQueue(api, POLL_MS));
    await tick(0);
    expect(result.current).toEqual(snapshot);
    await tick(POLL_MS);
    expect(queue).toHaveBeenCalledTimes(2);
    await tick(POLL_MS);
    expect(queue).toHaveBeenCalledTimes(3);
  });

  it("keeps a single request in flight", async () => {
    let release: (() => void) | undefined;
    const pending = new Promise<QueueSnapshot>((resolve) => {
      release = () => resolve(snapshot);
    });
    const queue = vi.fn<DashboardApi["queue"]>().mockReturnValue(pending);
    const api = { queue } as unknown as DashboardApi;
    const { result } = renderHook(() => useSlotQueue(api, POLL_MS));
    await tick(0);
    await tick(POLL_MS * 3);
    expect(queue).toHaveBeenCalledTimes(1);
    await act(async () => {
      release?.();
      await pending;
    });
    await tick(POLL_MS);
    expect(result.current).toEqual(snapshot);
    expect(queue).toHaveBeenCalledTimes(2);
  });

  it("keeps the previous snapshot through a read failure", async () => {
    const queue = vi
      .fn<DashboardApi["queue"]>()
      .mockResolvedValueOnce(snapshot)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(snapshot);
    const api = { queue } as unknown as DashboardApi;
    const { result } = renderHook(() => useSlotQueue(api, POLL_MS));
    await tick(0);
    await tick(POLL_MS);
    expect(result.current).toEqual(snapshot);
    expect(queue).toHaveBeenCalledTimes(2);
  });

  it("clears its timer on unmount without further requests", async () => {
    const queue = vi.fn<DashboardApi["queue"]>().mockResolvedValue(snapshot);
    const api = { queue } as unknown as DashboardApi;
    const { unmount } = renderHook(() => useSlotQueue(api, POLL_MS));
    await tick(0);
    unmount();
    await tick(POLL_MS * 5);
    expect(queue).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
