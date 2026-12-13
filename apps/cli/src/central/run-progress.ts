// CentralRun progress persistence: per-stream snapshot plus movement
// stamps (spec dashboard-history-progress). The snapshot goes out in the same
// fenced UPDATE as the counters — whole JSON, never a patch.

import { encodeScanProgress } from "@codescan/history";

import { createActivityTracker } from "../stream-activity.js";
import type { CentralRunSession } from "./lease.js";
import { CentralHistoryError, OWNERSHIP_LOST } from "./lease.js";
import type { CentralRun } from "./run.js";

export const onProgress = ({
  assertOwned,
  state,
  store,
  scanId,
  owner,
}: CentralRunSession): CentralRun["onProgress"] => {
  const tracker = createActivityTracker();
  return (progress) => {
    assertOwned();
    const snapshot = encodeScanProgress({
      perStream: progress.perStream,
      streamActivity: tracker.track(progress.perStream, Date.now()),
      ...(progress.files === undefined ? {} : { files: progress.files }),
    });
    if (
      !store.updateProgress(
        scanId,
        progress.done,
        progress.total,
        owner,
        snapshot,
      )
    ) {
      state.failure = true;
      throw new CentralHistoryError(OWNERSHIP_LOST);
    }
  };
};
