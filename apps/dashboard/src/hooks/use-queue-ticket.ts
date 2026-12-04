import { useEffect, useRef, useState } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import { ApiError } from "../api/http-api.js";
import type { QueueTicket } from "../api/types.js";

/** Polls one queue ticket until it leaves the queue. Started tickets stop
 * the timer and report through `onStarted`; every other state is delivered
 * as state and through `onTicket` for the caller to handle. A slow response
 * never stacks overlapping polls; the timer is cleared on unmount. */

const DEFAULT_TICKET_POLL_MS = 3000;

interface QueueTicketDeps {
  readonly api: DashboardApi;
  readonly ticketId: string | null;
  readonly pollIntervalMs?: number;
  readonly onStarted?: (scanId: string) => void;
  readonly onTicket?: (ticket: QueueTicket) => void;
}

const LOST_TICKET: QueueTicket = {
  state: "failed",
  error: {
    code: "not-found",
    message:
      "This queued scan is gone — the dashboard restarted. Start it again.",
  },
};

/** One poll. A transient read failure yields no ticket and continues;
 * `done` marks a settled ticket the caller must not poll again. */
const pollTicket = async (
  api: DashboardApi,
  ticketId: string,
): Promise<{ readonly ticket: QueueTicket | null; readonly done: boolean }> => {
  try {
    const ticket = await api.queueTicket(ticketId);
    return { ticket, done: ticket.state !== "queued" };
  } catch (error) {
    // The ticket is gone (pruned, or `ui` restarted and the queue with it):
    // tell the user instead of waiting forever.
    if (error instanceof ApiError && error.code === "not-found") {
      return { ticket: LOST_TICKET, done: true };
    }
    return { ticket: null, done: false };
  }
};

const useCallbackRef = <T>(value: T | undefined) => {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
};

/** Self-scheduling poll loop: a slow response never stacks overlapping
 * polls. Returns the cleanup. A late answer after cleanup is dropped, so
 * a previous ticket never navigates. */
const startTicketPoll = (
  api: DashboardApi,
  ticketId: string,
  pollIntervalMs: number,
  deliver: (ticket: QueueTicket) => void,
): (() => void) => {
  // eslint-disable-next-line no-restricted-syntax -- rescheduled on every tick
  let timer: ReturnType<typeof setTimeout> | undefined;
  // eslint-disable-next-line no-restricted-syntax -- mutated by the cleanup
  let stopped = false;
  const tick = async (): Promise<void> => {
    const { ticket: state, done } = await pollTicket(api, ticketId);
    if (stopped) {
      return;
    }
    if (state !== null) {
      deliver(state);
    }
    if (!done) {
      timer = setTimeout(() => void tick(), pollIntervalMs);
    }
  };
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};

export const useQueueTicket = ({
  api,
  ticketId,
  pollIntervalMs = DEFAULT_TICKET_POLL_MS,
  onStarted,
  onTicket,
}: QueueTicketDeps): { readonly ticket: QueueTicket | null } => {
  const [current, setCurrent] = useState<{
    readonly id: string | null;
    readonly ticket: QueueTicket | null;
  }>({ id: null, ticket: null });
  const startedRef = useCallbackRef(onStarted);
  const ticketRef = useCallbackRef(onTicket);

  useEffect(() => {
    if (ticketId === null) {
      return;
    }
    return startTicketPoll(api, ticketId, pollIntervalMs, (state) => {
      if (state.state === "started") {
        startedRef.current?.(state.scanId);
      } else {
        setCurrent({ id: ticketId, ticket: state });
        ticketRef.current?.(state);
      }
    });
  }, [api, ticketId, pollIntervalMs, startedRef, ticketRef]);

  // A ticket from the previous id never leaks into the new wait: only the
  // state stored for the current id is visible.
  return { ticket: current.id === ticketId ? current.ticket : null };
};
