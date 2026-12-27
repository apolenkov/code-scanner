import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { QueueSnapshot } from "../../api/types.js";
import { QueueSection, useQueue } from "./queue-section.js";

const testCase1 = async (): Promise<void> => {
  const { api } = queueApi(snapshot);
  const { setUrl } = renderSection(api);
  const root = await section();
  const link = await within(root).findByRole("link", { name: "w" });
  expect(link.getAttribute("href")).toBe("?scan=s1");
  fireEvent.click(link);
  expect(setUrl).toHaveBeenCalledWith({ scan: "s1" }, "push");
  expect(within(root).getByText("#1")).toBeDefined();
  expect(within(root).getByText("#2")).toBeDefined();
  expect(within(root).getByText("erp")).toBeDefined();
};

const testCase2 = async (): Promise<void> => {
  const { api } = queueApi(snapshot);
  const { setUrl } = renderSection(api);
  const root = await section();
  fireEvent.click(await within(root).findByRole("link", { name: "w" }), {
    metaKey: true,
  });
  expect(setUrl).not.toHaveBeenCalled();
};

const testCase3 = async (): Promise<void> => {
  const { api, queue, cancelQueued } = queueApi(snapshot);
  const cancellation = Promise.withResolvers<undefined>();
  cancelQueued.mockReturnValueOnce(cancellation.promise);
  renderSection(api);
  const root = await section();
  const cancel = (
    await within(root).findAllByRole("button", {
      name: "Cancel",
    })
  )[0];
  if (cancel === undefined) {
    throw new TypeError("expected a cancel button");
  }
  fireEvent.click(cancel);
  expect(await screen.findByText("Cancelling…")).toBeDefined();
  expect(cancelQueued).toHaveBeenCalledWith("t1");
  cancellation.resolve(undefined);
  await waitFor(() => {
    expect(queue).toHaveBeenCalledTimes(2);
  });
};

const testCase4 = async (): Promise<void> => {
  const { api } = queueApi(empty);
  renderSection(api);
  const root = await section();
  expect(await within(root).findByText("Nothing queued")).toBeDefined();
  expect(within(root).queryByRole("link")).toBeNull();
};

const testCase5 = async (): Promise<void> => {
  const { api } = queueApi(new Error("daemon down"));
  renderSection(api);
  expect(await screen.findByRole("alert")).toBeDefined();
};

const refreshesQueue = async (): Promise<void> => {
  vi.useFakeTimers();
  try {
    const { api, queue } = queueApi(snapshot, empty);
    const mounted = renderSection(api);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.queryAllByRole("button", { name: "Cancel" })).toHaveLength(0);
    expect(screen.getByText("Nothing queued")).toBeDefined();
    expect(queue).toHaveBeenCalledTimes(2);
    mounted.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(queue).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
};

const keepsQueueOnError = async (): Promise<void> => {
  vi.useFakeTimers();
  try {
    const { api, queue } = queueApi(snapshot, empty);
    queue.mockRejectedValueOnce(new Error("offline"));
    renderSection(api);
    await act(() => vi.advanceTimersByTimeAsync(0));
    const buttons = screen.getAllByRole("button", { name: "Cancel" });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.queryAllByRole("button", { name: "Cancel" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "w" })).toBeDefined();
    expect(screen.getByRole("alert").textContent).toContain("refresh");
    expect(screen.getAllByRole("button", { name: "Cancel" })[0]).toBe(buttons[0]);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Nothing queued")).toBeDefined();
    expect(queue).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
};

const waitsForSlowRead = async (): Promise<void> => {
  vi.useFakeTimers();
  try {
    const { api, queue } = queueApi(snapshot, empty);
    const pending = Promise.withResolvers<QueueSnapshot>();
    queue.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValue(empty);
    const mounted = renderSection(api);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(queue).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(snapshot);
      await pending.promise;
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(queue).toHaveBeenCalledTimes(2);
    mounted.unmount();
  } finally {
    vi.useRealTimers();
  }
};

const snapshot: QueueSnapshot = {
  items: [
    {
      ticketId: "t1",
      targetDir: "/home/op/erp",
      repoName: "erp",
      position: 1,
      enqueuedAt: 7,
    },
    {
      ticketId: "t2",
      targetDir: "/home/op/notes",
      repoName: "notes",
      position: 2,
      enqueuedAt: 8,
    },
  ],
  active: { scanId: "s1", targetDir: "/home/op/w", repoName: "w" },
};

const empty: QueueSnapshot = { items: [], active: null };

const queueApi = (
  first: QueueSnapshot | Error,
  rest: QueueSnapshot = first instanceof Error ? snapshot : first,
) => {
  const queue = vi.fn<DashboardApi["queue"]>();
  if (first instanceof Error) {
    queue.mockRejectedValueOnce(first);
  } else {
    queue.mockResolvedValueOnce(first);
  }
  queue.mockResolvedValue(rest);
  const cancelQueued = vi.fn<DashboardApi["cancelQueued"]>().mockResolvedValue(undefined);
  return {
    api: { queue, cancelQueued } as unknown as DashboardApi,
    queue,
    cancelQueued,
  };
};

const renderSection = (api: DashboardApi) => {
  const setUrl = vi.fn();
  const Harness = () => {
    const state = useQueue(api);
    return <QueueSection queue={state} setUrl={setUrl} />;
  };
  const { unmount } = render(<Harness />);
  return { setUrl, unmount };
};

const section = async (): Promise<HTMLElement> => screen.findByRole("region", { name: "Queue" });

describe("QueueSection", () => {
  it("links the active scan and lists waiting tickets with positions", testCase1);

  it("leaves modified clicks on the active scan to the browser", testCase2);

  it("cancels a ticket and reloads the snapshot", testCase3);

  it("shows an empty queue without an active scan", testCase4);

  it("refreshes the queue while Projects remains open and stops on unmount", refreshesQueue);

  it("does not stack polls when a queue read is slow", waitsForSlowRead);

  it("keeps the active scan and Cancel buttons until polling recovers", keepsQueueOnError);

  it("reports a queue that cannot be loaded", testCase5);
});
