// Retry-round runner: re-runs one group for selected streams and commits
// the merged result. Effects are explicit so the dispatch scope never
// crosses into this module as a type.

import type { DetectorId } from "../../domain/finding/finding-kind.js";
import { canReusePiResult } from "../pi/pi-result-reuse.js";
import type { Detector } from "../ports/detector.port.js";
import { isStreamAborted } from "../scan-control/scan-stream-control.js";
import type { RunMember } from "../scan-group/scan-pack.js";
import { scanGroup } from "../scan-group/scan-pipeline.js";
import { newResumeKeys } from "../scan-progress/scan-resume-keys.js";
import type { StreamOutcome } from "../scan-result/scan-aggregation.js";
import type { DedupeGroup, GroupScan } from "../scan-result/scan-types.js";
import type { Semaphore } from "../shared/semaphore.js";
import type { RetryBatch, RetryRunner } from "./scan-retry.js";
import type { RetryScope } from "./scan-retry-scope.js";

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

// Mark pending Pi only in history, after filtering out fully resumed groups.
const historyScan = (scan: GroupScan, pi: Detector | undefined, scope: RetryScope): GroupScan => {
  if (pi === undefined || scan.piStatus !== undefined || scan.perStream.has("pi")) return scan;
  const stopped = scope.stop.check() !== undefined || isStreamAborted(scope.runDeps, "pi");
  return {
    ...scan,
    perStream: new Map(scan.perStream).set("pi", "skipped"),
    ...(stopped && scan.group.skippedReason === undefined
      ? { interruptedStreams: [...(scan.interruptedStreams ?? []), "pi" as const] }
      : {}),
  };
};

const emissionMarkers = (piPending: boolean, scope: RetryScope) => ({
  ...(piPending ? { piPending: true as const } : {}),
  ...(scope.stop.check() !== undefined ? { stopped: true as const } : {}),
});

/** Emit onGroupCompleted only when the group produced a fresh outcome:
 * new checked keys, or any stream that ended skipped/error — its
 * verdict row must match files[] in the report, but it persists no
 * resumeKey, so a resume retries it. Only a fully resumed group (every
 * stream already persisted, no new key) has nothing to add and stays
 * silent. */
export const emitIfFresh = (group: DedupeGroup, scan: GroupScan, scope: RetryScope): void => {
  const pi = scope.enabled.find((detector) => detector.id === "pi");
  const piProvenance = pi?.piReviewProvenance;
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
  const result = historyScan(scan, pi, scope);
  scope.callSink(() =>
    scope.deps.onGroupCompleted?.({
      ...emissionMarkers(result !== scan, scope),
      ...(result.interruptedStreams === undefined
        ? {}
        : { interruptedStreams: result.interruptedStreams }),
      sha256: group.canonical.sha256,
      paths: group.paths,
      scan: result,
      resumeKeys,
    }),
  );
};

/** One finished group: progress, conditional history emit, flush note. */
export interface GroupCommit {
  readonly piEligible: ReadonlySet<string>;
  readonly noteComplete: () => void;
  readonly persist: (scan: GroupScan) => void;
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
  const { scan, scope, commit } = request;
  scope.tracker.complete(scan);
  commit.persist(scan);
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
    stopped: () => scope.stop.check() !== undefined,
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

export interface RetryDispatchRequest extends RetryBatch {
  readonly run: RunMember;
}

export type RetryDispatch = (request: RetryDispatchRequest) => Promise<void>;

/** Builds the retry runner over explicit effects: re-runs carry no
 * progress or history side effects, the merged result is committed once
 * per group through the same path as the main pass. */
export const createRetryRunner = (
  scope: RetryScope,
  commit: GroupCommit,
  dispatch: RetryDispatch,
): RetryRunner => ({
  runGroups: (batch, finish) =>
    dispatch({
      ...batch,
      run: (group, prescanned) => {
        if (
          scope.hasFailed() ||
          scope.hasSinkFailed() ||
          (scope.stop.check() !== undefined &&
            !batch.detectors.every((detector) => prescanned?.has(detector.id) === true))
        ) {
          return Promise.resolve(undefined);
        }
        return runGroupScan({ group, detectors: batch.detectors, scope, commit, prescanned })
          .then((scan) => {
            if (scan !== undefined) finish(group, scan);
            return scan;
          })
          .catch((error: unknown) => throwGroupFailure(scope, error));
      },
    }),
  finishGroup: (group, scan) => {
    commitFinishedGroup({ group, scan, scope, commit });
  },
});
