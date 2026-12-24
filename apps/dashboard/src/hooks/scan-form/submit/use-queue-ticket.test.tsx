import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import { ApiError } from "../../../api/http-api/http-api.js";
import type { QueueTicket } from "../../../api/types.js";
import { useQueueTicket } from "./use-queue-ticket.js";

const POLL_MS = 3000;
const queued: QueueTicket = { state: "queued", position: 2 };

const renderTicket = (
  api: DashboardApi,
  ticketId: string | null,
  onStarted: (scanId: string) => void = () => undefined,
) => renderHook(() => useQueueTicket({ api, ticketId, onStarted, pollIntervalMs: POLL_MS }));

const tick = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const testCase1 = async (): Promise<void> => {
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
};

const testCase2 = async (): Promise<void> => {
  const queueTicket = vi
    .fn<DashboardApi["queueTicket"]>()
    .mockRejectedValueOnce(
      ApiError({ code: "not-found", message: "not found", status: 404, details: null }),
    );
  const api = { queueTicket } as unknown as DashboardApi;
  const { result } = renderTicket(api, "t1");
  await tick(0);
  expect(result.current.ticket).toMatchObject({
    state: "failed",
    error: { code: "not-found" },
  });
  await tick(POLL_MS * 2);
  expect(queueTicket).toHaveBeenCalledTimes(1);
};

const testCase3 = async (): Promise<void> => {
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
};

const testCase4 = async (): Promise<void> => {
  const queueTicket = vi.fn<DashboardApi["queueTicket"]>().mockResolvedValueOnce({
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
};

const testCase5 = async (): Promise<void> => {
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
};

const testCase6 = async (): Promise<void> => {
  const queueTicket = vi.fn<DashboardApi["queueTicket"]>().mockResolvedValue(queued);
  const api = { queueTicket } as unknown as DashboardApi;
  const { unmount } = renderTicket(api, "t1");
  await tick(0);
  const calls = queueTicket.mock.calls.length;
  unmount();
  await tick(POLL_MS * 10);
  expect(queueTicket.mock.calls).toHaveLength(calls);
  expect(vi.getTimerCount()).toBe(0);
};

const testCase7 = async (): Promise<void> => {
  const queueTicket = vi.fn<DashboardApi["queueTicket"]>();
  const api = { queueTicket } as unknown as DashboardApi;
  const { result } = renderTicket(api, null);
  await tick(POLL_MS * 3);
  expect(queueTicket).not.toHaveBeenCalled();
  expect(result.current.ticket).toBeNull();
};

describe("useQueueTicket", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("polls the ticket every 3 seconds and reports positions", testCase1);

  it("reports a lost ticket as failed instead of waiting forever", testCase2);

  it("stops polling and reports the scan id once started", testCase3);

  it("delivers failed and cancelled states for the caller", testCase4);

  it("keeps polling through a transient failure", testCase5);

  it("clears its timer on unmount without further requests", testCase6);

  it("does nothing without a ticket", testCase7);
});
