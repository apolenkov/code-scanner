import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { QueueSnapshot } from "../api/types.js";
import { QueueSection, useQueue } from "./queue-section.js";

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
  const cancelQueued = vi
    .fn<DashboardApi["cancelQueued"]>()
    .mockResolvedValue(undefined);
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
  render(<Harness />);
  return { setUrl };
};

const section = async (): Promise<HTMLElement> =>
  screen.findByRole("region", { name: "Queue" });

describe("QueueSection", () => {
  it("links the active scan and lists waiting tickets with positions", async () => {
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
  });

  it("leaves modified clicks on the active scan to the browser", async () => {
    const { api } = queueApi(snapshot);
    const { setUrl } = renderSection(api);
    const root = await section();
    fireEvent.click(await within(root).findByRole("link", { name: "w" }), {
      metaKey: true,
    });
    expect(setUrl).not.toHaveBeenCalled();
  });

  it("cancels a ticket and reloads the snapshot", async () => {
    const { api, queue, cancelQueued } = queueApi(snapshot);
    const cancellation = Promise.withResolvers<void>();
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
    cancellation.resolve();
    await waitFor(() => expect(queue).toHaveBeenCalledTimes(2));
  });

  it("shows an empty queue without an active scan", async () => {
    const { api } = queueApi(empty);
    renderSection(api);
    const root = await section();
    expect(await within(root).findByText("Nothing queued")).toBeDefined();
    expect(within(root).queryByRole("link")).toBeNull();
  });

  it("reports a queue that cannot be loaded", async () => {
    const { api } = queueApi(new Error("daemon down"));
    renderSection(api);
    expect(await screen.findByRole("alert")).toBeDefined();
  });
});
