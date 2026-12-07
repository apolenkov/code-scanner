import type { HistoryStore } from "@codescan/history";

import type { CentralRun } from "../central/history.js";

export const closeFailedStart = (
  central: CentralRun,
  store: HistoryStore,
): void => {
  if (
    store.getScan(central.scanId) !== undefined &&
    store.scanRuns(central.scanId).some((run) => run.status === "running")
  ) {
    try {
      central.finish("failed", undefined);
    } catch {
      /* A lost lease must not write a terminal state. */
    }
  }
  central.close();
};
