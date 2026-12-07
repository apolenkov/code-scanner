import { useEffect, useState } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import type { QueueSnapshot } from "../api/types.js";

/** Queue snapshot behind the header slot chip: one `GET /api/queue`
 * on mount, then a self-scheduling re-read. A slow response never stacks
 * overlapping polls (a single request stays in flight); the timer is
 * cleared on unmount. Read failures keep the previous snapshot. */

const DEFAULT_SLOT_POLL_MS = 10_000;

const fetchSnapshot = async (
  api: DashboardApi,
  onSnapshot: (snapshot: QueueSnapshot) => void,
): Promise<void> => {
  try {
    onSnapshot(await api.queue());
  } catch {
    // A transient read failure must not hide a running scan's chip.
  }
};

export const useSlotQueue = (
  api: DashboardApi,
  pollIntervalMs: number = DEFAULT_SLOT_POLL_MS,
): QueueSnapshot | null => {
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let inFlight = false;
    const tick = async (): Promise<void> => {
      if (!inFlight) {
        inFlight = true;
        await fetchSnapshot(api, (next) => {
          if (!stopped) {
            setSnapshot(next);
          }
        });
        inFlight = false;
      }
      if (!stopped) {
        timer = setTimeout(() => void tick(), pollIntervalMs);
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [api, pollIntervalMs]);
  return snapshot;
};
