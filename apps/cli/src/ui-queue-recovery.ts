import type { HistoryStore } from "@codescan/history";

import { assertScanTarget } from "./ui-preflight.js";

/** A filesystem observation is never permission to overwrite a live claim. */
export const recoverQueueTargets = async (
  store: HistoryStore,
  staleMs: number,
  closed: () => boolean,
): Promise<void> => {
  for (const ticket of store.scanQueue.pending()) {
    if (closed()) return;
    if (
      ticket.request === undefined ||
      (ticket.scanId !== undefined &&
        store.lockState(ticket.scanId, staleMs)?.live === true)
    )
      continue;
    try {
      await assertScanTarget(ticket.request.targetDir);
    } catch {
      store.scanQueue.recover(ticket.ticketId, staleMs, "preflight-failed");
    }
  }
};
