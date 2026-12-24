import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import { makeDefaultUrlState } from "../../../test-utils/fixtures.js";
import { useScanSubmit } from "./use-scan-submit.js";

const depsFor = (api: DashboardApi) => ({
  api,
  url: {
    ...makeDefaultUrlState(),
    view: "new" as const,
    path: "/repo/erp",
    streams: ["agw"],
  },
  setUrl: vi.fn(),
  ossTools: [] as readonly string[],
  reveal: false,
  drift: { ready: true, drifted: false, acknowledged: false },
  driftError: undefined,
});

const queuedApi = (): DashboardApi =>
  ({
    createScan: vi
      .fn<DashboardApi["createScan"]>()
      .mockResolvedValue({ ticketId: "t1", queued: true, position: 1 }),
    queueTicket: vi
      .fn<DashboardApi["queueTicket"]>()
      .mockResolvedValue({ state: "queued", position: 1 }),
    cancelQueued: vi.fn<DashboardApi["cancelQueued"]>().mockResolvedValue(undefined),
  }) as unknown as DashboardApi;

const testCase1 = async (): Promise<void> => {
  const api = queuedApi();
  const { result, unmount } = renderHook(() => useScanSubmit(depsFor(api)));
  await act(async () => {
    await result.current.submit();
  });
  expect(result.current.queued?.ticketId).toBe("t1");
  await act(async () => {
    await result.current.cancelQueued();
  });
  expect(result.current.queued).toBeNull();
  expect(result.current.undoAvailable).toBe(true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8000);
  });
  expect(result.current.undoAvailable).toBe(false);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
};

describe("useScanSubmit undo", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("drops the undo offer after 8 seconds", testCase1);
});
