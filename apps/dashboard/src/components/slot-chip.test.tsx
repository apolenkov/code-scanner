import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { QueueSnapshot } from "../api/types.js";
import { SlotChip } from "./slot-chip.js";

const snapshot: QueueSnapshot = {
  items: [
    {
      ticketId: "t1",
      targetDir: "/home/op/a",
      repoName: "a",
      position: 1,
      enqueuedAt: 7,
    },
    {
      ticketId: "t2",
      targetDir: "/home/op/b",
      repoName: "b",
      position: 2,
      enqueuedAt: 8,
    },
  ],
  active: { scanId: "s1", targetDir: "/home/op/w", repoName: "sample-app" },
};

type Listener = (event: { readonly data: string }) => void;

class FakeSource {
  static readonly instances: FakeSource[] = [];
  readonly url: string;
  readonly listeners = new Map<string, Listener>();
  closed = false;

  constructor(url: string) {
    this.url = url;
    FakeSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, listener);
  }

  close(): void {
    this.closed = true;
  }

  emit(type: string, data: unknown): void {
    this.listeners.get(type)?.({ data: JSON.stringify(data) });
  }
}

const progress = {
  done: 43,
  total: 100,
  perStream: {},
  phase: { name: "scan" },
  at: 7,
};

const renderChip = (api: DashboardApi) => {
  const openScan = vi.fn<(scanId: string) => void>();
  render(
    <SlotChip
      api={api}
      openScan={(scanId: string) => () => openScan(scanId)}
    />,
  );
  return { openScan };
};

const queueApi = (snapshot: QueueSnapshot | null) => {
  const queue = vi
    .fn<DashboardApi["queue"]>()
    .mockResolvedValue(snapshot ?? { items: [], active: null });
  return { queue, api: { queue } as unknown as DashboardApi };
};

describe("SlotChip", () => {
  afterEach(() => {
    // Unmount while EventSource is still available: cleanup may flush a
    // pending progress effect before the component is removed.
    cleanup();
    vi.unstubAllGlobals();
    FakeSource.instances.length = 0;
  });

  it("shows the active scan with percent and queued count", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const { api } = queueApi(snapshot);
    renderChip(api);
    const link = await screen.findByRole("link");
    expect(link.textContent).toBe("● sample-app · 2 queued");
    expect(link.getAttribute("href")).toBe("?scan=s1");
    await waitFor(() => expect(FakeSource.instances).toHaveLength(1));
    const source = FakeSource.instances[0];
    if (source === undefined) {
      throw new TypeError("expected the progress stream");
    }
    expect(source.url).toBe("/api/scans/s1/progress");
    source.emit("progress", progress);
    expect(await screen.findByText(/43%/)).toBeDefined();
    expect(link.textContent).toBe("● sample-app 43% · 2 queued");
  });

  it("waits for the first progress event before showing a percent", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const { api } = queueApi(snapshot);
    renderChip(api);
    const link = await screen.findByRole("link");
    expect(link.textContent).not.toContain("%");
    await waitFor(() => expect(FakeSource.instances).toHaveLength(1));
    FakeSource.instances[0]?.emit("progress", progress);
    expect(await screen.findByText(/43%/)).toBeDefined();
  });

  it("keeps details for wide screens only", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const { api } = queueApi(snapshot);
    renderChip(api);
    const link = await screen.findByRole("link");
    const details = within(link).getByText(/2 queued/);
    expect(details.className).toContain("hidden");
    expect(details.className).toContain("sm:inline");
    const name = within(link).getByText(/sample-app/);
    expect(name.className).toContain("hidden");
  });

  it("opens the active scan on click", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const { api } = queueApi(snapshot);
    const { openScan } = renderChip(api);
    fireEvent.click(await screen.findByRole("link"));
    expect(openScan).toHaveBeenCalledWith("s1");
  });

  it("renders nothing when the slot is free", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const { api } = queueApi(null);
    const { container } = render(
      <SlotChip api={api} openScan={() => () => undefined} />,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(container.textContent).toBe("");
    expect(FakeSource.instances).toHaveLength(0);
  });

  it("adds no live region of its own", async () => {
    vi.stubGlobal("EventSource", FakeSource);
    const { api } = queueApi(snapshot);
    const { container } = render(
      <SlotChip api={api} openScan={() => () => undefined} />,
    );
    await screen.findByRole("link");
    expect(within(container).queryByRole("status")).toBeNull();
  });
});
