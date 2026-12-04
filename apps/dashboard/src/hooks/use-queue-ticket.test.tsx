import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import { ApiError } from "../api/http-api.js";
import type { QueueTicket } from "../api/types.js";
import { useQueueTicket } from "./use-queue-ticket.js";

const POLL_MS = 3000;
const queued: QueueTicket = { state: "queued", position: 2 };

const renderTicket = (
  api: DashboardApi,
  ticketId: string | null,
  onStarted: (scanId: string) => void = () => undefined,
) =>
  renderHook(() =>
    useQueueTicket({ api, ticketId, onStarted, pollIntervalMs: POLL_MS }),
  );

const tick = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("useQueueTicket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls the ticket every 3 seconds and reports positions", async () => {
    const queueTicket = vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValueOnce(queued)
      .mockResolvedValueOnce({ state: "queued", position: 1 });
    const api = { queueTicket } as unknown as DashboardApi;
    const { result } = renderTicket(api, "t1");
    await tick(0);
    expect(result.current.ticket).toEqual(queued);
    expect(queueTicket).toHaveBeenCalledTimes(1);
    await tick(POLL_MS);
    expect(queueTicket).toHaveBeenCalledTimes(2);
    expect(result.current.ticket).toEqual({ state: "queued", position: 1 });
  });

  it("reports a lost ticket as failed instead of waiting forever", async () => {
    const queueTicket = vi
      .fn<DashboardApi["queueTicket"]>()
      .mockRejectedValueOnce(new ApiError("not-found", "not found", 404, null));
    const api = { queueTicket } as unknown as DashboardApi;
    const { result } = renderTicket(api, "t1");
    await tick(0);
    expect(result.current.ticket).toMatchObject({
      state: "failed",
      error: { code: "not-found" },
    });
    await tick(POLL_MS * 2);
    expect(queueTicket).toHaveBeenCalledTimes(1);
  });

  it("stops polling and reports the scan id once started", async () => {
    const queueTicket = vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValueOnce(queued)
      .mockResolvedValueOnce({ state: "started", scanId: "s9" });
    const api = { queueTicket } as unknown as DashboardApi;
    const onStarted = vi.fn();
    renderTicket(api, "t1", onStarted);
    await tick(0);
    await tick(POLL_MS);
    expect(onStarted).toHaveBeenCalledWith("s9");
    const calls = queueTicket.mock.calls.length;
    await tick(POLL_MS * 3);
    expect(queueTicket.mock.calls).toHaveLength(calls);
  });

  it("delivers failed and cancelled states for the caller", async () => {
    const queueTicket = vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValueOnce({
        state: "failed",
        error: { code: "target-gone", message: "gone" },
      } satisfies QueueTicket);
    const api = { queueTicket } as unknown as DashboardApi;
    const { result } = renderTicket(api, "t1");
    await tick(0);
    expect(result.current.ticket).toEqual({
      state: "failed",
      error: { code: "target-gone", message: "gone" },
    });
    const calls = queueTicket.mock.calls.length;
    await tick(POLL_MS * 2);
    expect(queueTicket.mock.calls).toHaveLength(calls);
  });

  it("keeps polling through a transient failure", async () => {
    const queueTicket = vi
      .fn<DashboardApi["queueTicket"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(queued);
    const api = { queueTicket } as unknown as DashboardApi;
    const { result } = renderTicket(api, "t1");
    await tick(0);
    expect(result.current.ticket).toBeNull();
    await tick(POLL_MS);
    expect(queueTicket.mock.calls).toHaveLength(2);
    expect(result.current.ticket).toEqual(queued);
  });

  it("clears its timer on unmount without further requests", async () => {
    const queueTicket = vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValue(queued);
    const api = { queueTicket } as unknown as DashboardApi;
    const { unmount } = renderTicket(api, "t1");
    await tick(0);
    const calls = queueTicket.mock.calls.length;
    unmount();
    await tick(POLL_MS * 10);
    expect(queueTicket.mock.calls).toHaveLength(calls);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does nothing without a ticket", async () => {
    const queueTicket = vi.fn<DashboardApi["queueTicket"]>();
    const api = { queueTicket } as unknown as DashboardApi;
    const { result } = renderTicket(api, null);
    await tick(POLL_MS * 3);
    expect(queueTicket).not.toHaveBeenCalled();
    expect(result.current.ticket).toBeNull();
  });
});
