import type { Dispatch, SetStateAction } from "react";
import { useEffect, useEffectEvent, useState } from "react";

import type { DashboardApi } from "../../../api/contract/dashboard-api.js";
import { isApiError } from "../../../api/http-api/http-api.js";
import type { QueueTicket } from "../../../api/types.js";
import { isAborted, waitForDelay } from "../../common/poll-delay.js";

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
    message: "This queued scan is gone — the dashboard restarted. Start it again.",
  },
};

interface PolledTicket {
  readonly ticket: QueueTicket | null;
  readonly done: boolean;
}

/** One poll. A transient read failure yields no ticket and continues;
 * `done` marks a settled ticket the caller must not poll again. */
const pollTicket = async (api: DashboardApi, ticketId: string): Promise<PolledTicket> => {
  try {
    const ticket = await api.queueTicket(ticketId);
    return { ticket, done: ticket.state !== "queued" };
  } catch (error) {
    // The ticket is gone (pruned, or `ui` restarted and the queue with it):
    // tell the user instead of waiting forever.
    if (isApiError(error) && error.code === "not-found") {
      return { ticket: LOST_TICKET, done: true };
    }
    return { ticket: null, done: false };
  }
};

interface TicketPollArgs {
  readonly api: DashboardApi;
  readonly ticketId: string;
  readonly intervalMs: number;
  readonly signal: AbortSignal;
  readonly deliver: (ticket: QueueTicket) => void;
}

const runTicketPoll = async (args: TicketPollArgs): Promise<void> => {
  if (args.signal.aborted) {
    return;
  }
  const { ticket, done } = await pollTicket(args.api, args.ticketId);
  if (isAborted(args.signal)) {
    return;
  }
  if (ticket !== null) {
    args.deliver(ticket);
  }
  if (done) {
    return;
  }
  await waitForDelay(args.intervalMs, args.signal);
  await runTicketPoll(args);
};

interface StartPollArgs {
  readonly api: DashboardApi;
  readonly ticketId: string;
  readonly intervalMs: number;
  readonly deliver: (ticket: QueueTicket) => void;
}

/** Self-scheduling poll loop: a slow response never stacks overlapping
 * polls. Returns the cleanup. A late answer after cleanup is dropped, so
 * a previous ticket never navigates. */
const startTicketPoll = ({ api, ticketId, intervalMs, deliver }: StartPollArgs): (() => void) => {
  const controller = new AbortController();
  void runTicketPoll({ api, ticketId, intervalMs, signal: controller.signal, deliver });
  return () => {
    controller.abort();
  };
};

interface CurrentTicket {
  readonly id: string | null;
  readonly ticket: QueueTicket | null;
}

interface TicketPollingInput {
  readonly api: DashboardApi;
  readonly ticketId: string | null;
  readonly pollIntervalMs: number;
  readonly onStarted: ((scanId: string) => void) | undefined;
  readonly onTicket: ((ticket: QueueTicket) => void) | undefined;
  readonly setCurrent: Dispatch<SetStateAction<CurrentTicket>>;
}

interface TicketDelivery {
  readonly ticketId: string;
  readonly state: QueueTicket;
  readonly notifyStarted: (scanId: string) => void;
  readonly notifyTicket: (ticket: QueueTicket) => void;
  readonly setCurrent: Dispatch<SetStateAction<CurrentTicket>>;
}

const publishTicket = ({
  ticketId,
  state,
  notifyStarted,
  notifyTicket,
  setCurrent,
}: TicketDelivery): void => {
  if (state.state === "started") {
    notifyStarted(state.scanId);
    return;
  }
  setCurrent({ id: ticketId, ticket: state });
  notifyTicket(state);
};

const useTicketPolling = ({
  api,
  ticketId,
  pollIntervalMs,
  onStarted,
  onTicket,
  setCurrent,
}: TicketPollingInput): void => {
  const notifyStarted = useEffectEvent((scanId: string) => {
    onStarted?.(scanId);
  });
  const notifyTicket = useEffectEvent((ticket: QueueTicket) => {
    onTicket?.(ticket);
  });
  useEffect(() => {
    if (ticketId === null) {
      return;
    }
    return startTicketPoll({
      api,
      ticketId,
      intervalMs: pollIntervalMs,
      deliver: (state) => {
        publishTicket({ ticketId, state, notifyStarted, notifyTicket, setCurrent });
      },
    });
  }, [api, ticketId, pollIntervalMs, setCurrent]);
};

export const useQueueTicket = ({
  api,
  ticketId,
  pollIntervalMs = DEFAULT_TICKET_POLL_MS,
  onStarted,
  onTicket,
}: QueueTicketDeps): { readonly ticket: QueueTicket | null } => {
  const [current, setCurrent] = useState<CurrentTicket>({ id: null, ticket: null });
  useTicketPolling({ api, ticketId, pollIntervalMs, onStarted, onTicket, setCurrent });
  // A ticket from the previous id never leaks into the new wait: only the
  // state stored for the current id is visible.
  return { ticket: current.id === ticketId ? current.ticket : null };
};
