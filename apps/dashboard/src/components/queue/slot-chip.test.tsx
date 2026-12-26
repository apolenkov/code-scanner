import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { QueueSnapshot } from "../../api/types.js";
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

interface FakeSourceInstance {
  readonly url: string;
  readonly addEventListener: (type: string, listener: Listener) => void;
  readonly close: () => void;
  readonly emit: (type: string, data: unknown) => void;
}

const created = vi.fn<(source: FakeSourceInstance) => void>();

const FakeSource = function fakeSourceCtor(url: string): FakeSourceInstance {
  const listeners = vi.fn<(type: string, listener: Listener) => void>();
  const source: FakeSourceInstance = {
    url,
    addEventListener: (type, listener) => {
      listeners(type, listener);
    },
    close: vi.fn(),
    emit: (type, data) => {
      listeners.mock.calls
        .filter(([kind]) => kind === type)
        .forEach(([, listener]) => {
          listener({ data: JSON.stringify(data) });
        });
    },
  };
  created(source);
  return source;
};

const lastSource = (): FakeSourceInstance => {
  const source = created.mock.calls.at(-1)?.[0];
  if (source === undefined) {
    throw new TypeError("expected the progress stream");
  }
  return source;
};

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
      openScan={(scanId: string) => () => {
        openScan(scanId);
      }}
    />,
  );
  return { openScan };
};

const queueApi = (queueSnapshot: QueueSnapshot | null) => {
  const queue = vi
    .fn<DashboardApi["queue"]>()
    .mockResolvedValue(queueSnapshot ?? { items: [], active: null });
  return { queue, api: { queue } as unknown as DashboardApi };
};

const testCase1 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  renderChip(api);
  const link = await screen.findByRole("link");
  expect(link.textContent).toBe("● sample-app · 2 queued");
  expect(link.getAttribute("href")).toBe("?scan=s1");
  await waitFor(() => {
    expect(created.mock.calls).toHaveLength(1);
  });
  const source = lastSource();
  expect(source.url).toBe("/api/scans/s1/progress");
  source.emit("progress", progress);
  expect(await screen.findByText(/43%/)).toBeDefined();
  expect(link.textContent).toBe("● sample-app 43% · 2 queued");
  expect(link.getAttribute("aria-label")).toBe("Running: sample-app 43% · 2 queued");
};

const testCase2 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  renderChip(api);
  const link = await screen.findByRole("link");
  expect(link.textContent).not.toContain("%");
  await waitFor(() => {
    expect(created.mock.calls).toHaveLength(1);
  });
  lastSource().emit("progress", progress);
  expect(await screen.findByText(/43%/)).toBeDefined();
};

const testCase3 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  renderChip(api);
  const link = await screen.findByRole("link");
  expect(link.getAttribute("aria-label")).toBe("Running: sample-app · 2 queued");
  const details = within(link).getByText(/2 queued/);
  expect(details.className).toContain("hidden");
  expect(details.className).toContain("sm:inline");
  const name = within(link).getByText(/sample-app/);
  expect(name.className).toContain("hidden");
};

const testCase4 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  const { openScan } = renderChip(api);
  fireEvent.click(await screen.findByRole("link"));
  expect(openScan).toHaveBeenCalledWith("s1");
};

const testCase5 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(null);
  const { container } = render(<SlotChip api={api} openScan={() => () => undefined} />);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(container.textContent).toBe("");
  expect(created.mock.calls).toHaveLength(0);
};

const testCase6 = async (): Promise<void> => {
  vi.stubGlobal("EventSource", FakeSource);
  const { api } = queueApi(snapshot);
  const { container } = render(<SlotChip api={api} openScan={() => () => undefined} />);
  await screen.findByRole("link");
  expect(within(container).queryByRole("status")).toBeNull();
};

describe("SlotChip", () => {
  afterEach(() => {
    // Unmount while EventSource is still available: cleanup may flush a
    // pending progress effect before the component is removed.
    cleanup();
    vi.unstubAllGlobals();
    created.mockClear();
  });

  it("shows the active scan with percent and queued count", testCase1);

  it("waits for the first progress event before showing a percent", testCase2);

  it("keeps details for wide screens only", testCase3);

  it("opens the active scan on click", testCase4);

  it("renders nothing when the slot is free", testCase5);

  it("adds no live region of its own", testCase6);
});
