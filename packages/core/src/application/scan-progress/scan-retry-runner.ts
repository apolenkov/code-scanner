// Retry-round runner: re-runs one group for selected streams and commits
// the merged result. Effects are explicit so the dispatch scope never
// crosses into this module as a type.

import type { DetectorId } from "../../domain/baseline/finding-kind.js";
import type { Detector } from "../detector.port.js";
import { canReusePiResult } from "../pi-coverage/pi-result-reuse.js";
import type { StreamOutcome } from "../safe-diagnostic/scan-aggregation.js";
import { scanGroup } from "../scan-pack/scan-pipeline.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanConfig,
  ScanDeps,
  SemMap,
} from "../scan-stream-control/scan-types.js";
import type { Semaphore } from "../scan-stream-control/semaphore.js";
import type { StateCell } from "../scan-stream-control/state-cell.js";
import type { ProgressTracker } from "./scan-progress.js";
import { newResumeKeys } from "./scan-resume-keys.js";
import type { RetryRunner } from "./scan-retry.js";

/** The slice of dispatch state the emit/runner needs — every DispatchScope
 * satisfies it structurally, so no dispatch import is required. */
interface RetryScope {
  readonly enabled: readonly Detector[];
  readonly semaphores: SemMap;
  readonly config: ScanConfig;
  readonly runDeps: ScanDeps;
  readonly deps: ScanDeps;
  readonly tracker: ProgressTracker;
  readonly stop: { check: () => unknown };
  readonly failCtl: AbortController;
  readonly failFast: StateCell<unknown>;
  readonly hasFailed: () => boolean;
  readonly hasSinkFailed: () => boolean;
  readonly callSink: <T>(callback: (() => T) | undefined) => T | undefined;
}

const hasFreshOutcome = (
  scan: GroupScan,
  piReusable: boolean,
  resumeKeys: readonly string[],
): boolean =>
  scan.piStatus !== undefined ||
  scan.perStream.size === 0 ||
  resumeKeys.length > 0 ||
  (scan.perStream.get("pi") === "checked" && !piReusable) ||
  [...scan.perStream.values()].some((status) => status !== "checked");

/** Emit onGroupCompleted only when the group produced a fresh outcome:
 * new checked keys, or any stream that ended skipped/error — its
 * verdict row must match files[] in the report, but it persists no
 * resumeKey, so a resume retries it. Only a fully resumed group (every
 * stream already persisted, no new key) has nothing to add and stays
 * silent. */
export const emitIfFresh = (group: DedupeGroup, scan: GroupScan, scope: RetryScope): void => {
  const piProvenance = scope.enabled.find((detector) => detector.id === "pi")?.piReviewProvenance;
  const piReusable = canReusePiResult(piProvenance);
  const resumeKeys = newResumeKeys({
    scan,
    resumed: scope.deps.resume?.completed,
    ossTools: scope.config.ossTools,
    piProvenance,
    pathDependentStreams: new Set(
      scope.enabled
        .filter((detector) => detector.dependsOnPaths === true)
        .map((detector) => detector.id),
    ),
  });
  if (!hasFreshOutcome(scan, piReusable, resumeKeys)) return;
  scope.callSink(() =>
    scope.deps.onGroupCompleted?.({
      sha256: group.canonical.sha256,
      paths: group.paths,
      scan,
      resumeKeys,
    }),
  );
};

/** One finished group: progress, conditional history emit, flush note. */
export interface GroupCommit {
  readonly piEligible: ReadonlySet<string>;
  readonly noteComplete: () => void;
  readonly persist: boolean;
  readonly filesSem: Semaphore;
}

interface CommitContext {
  readonly scope: RetryScope;
  readonly commit: GroupCommit;
}

interface FinishedGroupRequest extends CommitContext {
  readonly group: DedupeGroup;
  readonly scan: GroupScan;
}

const commitFinishedGroup = (request: FinishedGroupRequest): GroupScan => {
  const { group, scan, scope, commit } = request;
  scope.tracker.complete(scan);
  if (commit.persist) emitIfFresh(group, scan, scope);
  commit.noteComplete();
  return scan;
};

interface RunGroupRequest extends CommitContext {
  readonly group: DedupeGroup;
  readonly detectors: readonly Detector[];
  readonly prescanned?: ReadonlyMap<DetectorId, StreamOutcome> | undefined;
}

const runGroupScan = (request: RunGroupRequest): Promise<GroupScan | undefined> => {
  const { group, detectors, scope, commit, prescanned } = request;
  return scanGroup({
    group,
    detectors,
    semaphores: scope.semaphores,
    filesSem: commit.filesSem,
    piEligible: commit.piEligible,
    config: scope.config,
    deps: scope.runDeps,
    prescanned,
  }).then((scan) => (scope.hasSinkFailed() || scope.hasFailed() ? undefined : scan));
};

const throwGroupFailure = (scope: RetryScope, error: unknown): never => {
  if (scope.failFast.get() === undefined) scope.failFast.set(error);
  scope.failCtl.abort(error);
  throw error;
};

export interface ScanOneGroupRequest extends CommitContext {
  readonly group: DedupeGroup;
  readonly prescanned?: ReadonlyMap<DetectorId, StreamOutcome> | undefined;
}

/** Stop-gated single-group run with progress and history commit. */
export const scanOneGroup = (request: ScanOneGroupRequest): Promise<GroupScan | undefined> => {
  const { group, scope, commit, prescanned } = request;
  // A pack member already holding results for every enabled stream needs
  // no new work: a stop that arrived during the shared call must not
  // discard it. Any other stream would start fresh work past the stop.
  if (
    scope.hasFailed() ||
    scope.hasSinkFailed() ||
    (scope.stop.check() !== undefined &&
      !scope.enabled.every((d) => prescanned?.has(d.id) === true))
  ) {
    return Promise.resolve(undefined);
  }
  return runGroupScan({ group, detectors: scope.enabled, scope, commit, prescanned })
    .then((scan) =>
      scan === undefined ? undefined : commitFinishedGroup({ group, scan, scope, commit }),
    )
    .catch((error: unknown) => throwGroupFailure(scope, error));
};

/** Builds the retry runner over explicit effects: re-runs carry no
 * progress or history side effects, the merged result is committed once
 * per group through the same path as the main pass. */
export const createRetryRunner = (scope: RetryScope, commit: GroupCommit): RetryRunner => ({
  runGroup: (group, detectors) => {
    if (scope.hasFailed() || scope.hasSinkFailed() || scope.stop.check() !== undefined) {
      return Promise.resolve(undefined);
    }
    return runGroupScan({ group, detectors, scope, commit }).catch((error: unknown) =>
      throwGroupFailure(scope, error),
    );
  },
  finishGroup: (group, scan) => {
    commitFinishedGroup({ group, scan, scope, commit });
  },
});
