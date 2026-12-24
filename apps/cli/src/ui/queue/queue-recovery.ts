import type { HistoryStore, QueuedScanRecord } from "@codescan/history";

import { assertScanTarget } from "../scan-input/preflight.js";

interface RecoveryInput {
  readonly store: HistoryStore;
  readonly staleMs: number;
  readonly closed: () => boolean;
}

const needsTargetCheck = (
  ticket: QueuedScanRecord,
  store: HistoryStore,
  staleMs: number,
): boolean => {
  if (ticket.request === undefined) return false;
  if (ticket.scanId === undefined) return true;
  return store.lockState(ticket.scanId, staleMs)?.live !== true;
};

const recoverOne = async (ticket: QueuedScanRecord, input: RecoveryInput): Promise<void> => {
  if (ticket.request === undefined) return;
  try {
    await assertScanTarget(ticket.request.targetDir);
  } catch {
    input.store.scanQueue.recover(ticket.ticketId, input.staleMs, "preflight-failed");
  }
};

const recoverAt = async (
  tickets: readonly QueuedScanRecord[],
  index: number,
  input: RecoveryInput,
): Promise<void> => {
  const ticket = tickets[index];
  if (ticket === undefined || input.closed()) return;
  if (needsTargetCheck(ticket, input.store, input.staleMs)) {
    await recoverOne(ticket, input);
  }
  await recoverAt(tickets, index + 1, input);
};

/** A filesystem observation is never permission to overwrite a live claim. */
export const recoverQueueTargets = async (
  store: HistoryStore,
  staleMs: number,
  closed: () => boolean,
): Promise<void> => {
  await recoverAt(store.scanQueue.pending(), 0, { store, staleMs, closed });
};
