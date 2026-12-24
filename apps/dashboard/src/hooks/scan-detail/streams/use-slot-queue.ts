import { useEffect, useState } from "react";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import type { QueueSnapshot } from "../../../api/types.js";
import { isAborted, waitForDelay } from "../../common/poll-delay.js";

/** Queue snapshot behind the header slot chip: one `GET /api/queue`
 * on mount, then a self-scheduling re-read. A slow response never stacks
 * overlapping polls (a single request stays in flight); the timer is
 * cleared on unmount. Read failures keep the previous snapshot. */

const DEFAULT_SLOT_POLL_MS = 10_000;

const fetchSnapshot = async (api: DashboardApi): Promise<QueueSnapshot | null> => {
  try {
    return await api.queue();
  } catch {
    // A transient read failure must not hide a running scan's chip.
    return null;
  }
};

interface PollArgs {
  readonly api: DashboardApi;
  readonly intervalMs: number;
  readonly signal: AbortSignal;
  readonly onSnapshot: (snapshot: QueueSnapshot) => void;
}

const pollSnapshots = async (args: PollArgs): Promise<void> => {
  if (args.signal.aborted) {
    return;
  }
  const next = await fetchSnapshot(args.api);
  if (isAborted(args.signal)) {
    return;
  }
  if (next !== null) {
    args.onSnapshot(next);
  }
  await waitForDelay(args.intervalMs, args.signal);
  await pollSnapshots(args);
};

export const useSlotQueue = (
  api: DashboardApi,
  pollIntervalMs: number = DEFAULT_SLOT_POLL_MS,
): QueueSnapshot | null => {
  const [snapshot, setSnapshot] = useState<QueueSnapshot | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void pollSnapshots({
      api,
      intervalMs: pollIntervalMs,
      signal: controller.signal,
      onSnapshot: (next) => {
        if (!controller.signal.aborted) {
          setSnapshot(next);
        }
      },
    });
    return () => {
      controller.abort();
    };
  }, [api, pollIntervalMs]);
  return snapshot;
};
