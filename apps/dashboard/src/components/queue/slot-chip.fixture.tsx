import { render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import type { QueueSnapshot } from "../../api/types.js";
import { SlotChip } from "./slot-chip.js";
export const snapshot: QueueSnapshot = {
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

export const created = vi.fn<(source: FakeSourceInstance) => void>();

export const FakeSource = function fakeSourceCtor(url: string): FakeSourceInstance {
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

export const lastSource = (): FakeSourceInstance => {
  const source = created.mock.calls.at(-1)?.[0];
  if (source === undefined) {
    throw new TypeError("expected the progress stream");
  }
  return source;
};

export const progress = {
  done: 43,
  total: 100,
  perStream: {},
  phase: { name: "scan" },
  at: 7,
};

export const renderChip = (api: DashboardApi): { readonly openScan: (scanId: string) => void } => {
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

export const queueApi = (
  queueSnapshot: QueueSnapshot | null,
): { readonly api: DashboardApi; readonly queue: DashboardApi["queue"] } => {
  const queue = vi
    .fn<DashboardApi["queue"]>()
    .mockResolvedValue(queueSnapshot ?? { items: [], active: null });
  return { queue, api: { queue } as unknown as DashboardApi };
};

export const slotWithProgress = async (event: unknown): Promise<HTMLElement> => {
  vi.stubGlobal("EventSource", FakeSource);
  renderChip(queueApi(snapshot).api);
  const link = await screen.findByRole("link");
  await waitFor(() => lastSource());
  lastSource().emit("progress", event);
  return link;
};
