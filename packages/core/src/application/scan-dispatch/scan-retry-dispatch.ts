// Retry rounds share main-pass admission, pack planning and stream semaphores.
import { runUnit } from "../scan-group/scan-pack.js";
import { batchStreamsOf, planUnits } from "../scan-group/scan-pack-plan.js";
import type { GroupCommit, RetryDispatch } from "../scan-retry/scan-retry-runner.js";
import type { Semaphore } from "../shared/semaphore.js";
import type { DispatchScope } from "./scan-dispatch.js";

export const createRetryDispatch =
  (scope: DispatchScope, commit: GroupCommit, admission: Semaphore): RetryDispatch =>
  async ({ attempt, groups, detectors, run }) => {
    // Pi's batch contract falls back to the per-file path when a batch fails.
    // Always isolate the last round, even when there is only one retry.
    const streams =
      attempt === 1 && (scope.runDeps.streamRetry?.maxAttempts ?? 0) > attempt
        ? batchStreamsOf(detectors.filter((detector) => detector.id !== "pi"))
        : [];
    const units = planUnits({ groups, streams, piEligible: commit.piEligible, scope });
    const results = await Promise.all(
      units.map((indices) =>
        admission.run(() =>
          runUnit({
            members: indices.flatMap((index) => groups[index] ?? []),
            streams,
            piEligible: commit.piEligible,
            scope,
            run,
            filesSem: commit.filesSem,
          }),
        ),
      ),
    );
    const rejected = results.flat().find((result) => result.status === "rejected");
    if (rejected !== undefined) throw scope.failFast.get() ?? rejected.reason;
  };
