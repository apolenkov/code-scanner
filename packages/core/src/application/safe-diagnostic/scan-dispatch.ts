// Group dispatch machinery for runScan: admission semaphore, per-group
// task (stop gate → scanGroup → progress → group-completed sink → flush
// note) and the chained cache-flush chain. Split from
// scan-orchestrator.ts — dispatch mechanics, not phase composition.

import type { CacheStore } from "../cache-deferred/cache.port.js";
import type { Detector } from "../detector.port.js";
import type { RunMember, Settled } from "../scan-pack/scan-pack.js";
import { runUnit } from "../scan-pack/scan-pack.js";
import type { BatchStream } from "../scan-pack/scan-pack-plan.js";
import { batchStreamsOf, planUnits } from "../scan-pack/scan-pack-plan.js";
import { streamLimit } from "../scan-pack/scan-pipeline.js";
import type { ProgressTracker } from "../scan-progress/scan-progress.js";
import { retryErrorGroups } from "../scan-progress/scan-retry.js";
import type { GroupCommit } from "../scan-progress/scan-retry-runner.js";
import {
  createRetryRunner,
  emitIfFresh,
  scanOneGroup,
} from "../scan-progress/scan-retry-runner.js";
import type { StopController } from "../scan-progress/scan-stop-controller.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanConfig,
  ScanDeps,
  SemMap,
} from "../scan-stream-control/scan-types.js";
import type { Semaphore } from "../scan-stream-control/semaphore.js";
import { createSemaphore } from "../scan-stream-control/semaphore.js";
import { createStateCell, type StateCell } from "../scan-stream-control/state-cell.js";

/** Per-run dispatch scope — the slice of the orchestrator's RunScope
 * the dispatch machinery needs (no `started`: timing is assembled back
 * in the orchestrator). */
export interface DispatchScope {
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly enabled: readonly Detector[];
  readonly semaphores: SemMap;
  readonly stop: StopController;
  readonly sinkCtl: AbortController;
  readonly sinkFailure: StateCell<unknown>;
  /** Fail-fast: the first internal group error aborts the run's
   * detector signal (cancelling in-flight work) and gates every group
   * not yet dispatched. `failFast.error` keeps the first cause. */
  readonly failCtl: AbortController;
  readonly failFast: StateCell<unknown>;
  /** failCtl.signal.aborted via a call — a property read would let TS
   * narrow a later check to `false` even though a sibling task can
   * abort between awaits. */
  readonly hasFailed: () => boolean;
  /** Read after awaits so sibling task failures remain visible here. */
  readonly hasSinkFailed: () => boolean;
  readonly callSink: <T>(callback: (() => T) | undefined) => T | undefined;
  readonly tracker: ProgressTracker;
  readonly runDeps: ScanDeps;
}

/** Pi-stream cap over sorted canonical paths (spec: "cost and time
 * limits"). */
const piEligibleSet = (
  groups: readonly DedupeGroup[],
  piMaxFiles: number | undefined,
): ReadonlySet<string> =>
  new Set(groups.slice(0, piMaxFiles ?? groups.length).map((g) => g.canonical.path));

/** Groups per flush batch — progress survives a killed run this often. */
const FLUSH_BATCH = 100;

// No batch barriers: waiting for a batch's slowest task would idle
// freed slots — the semaphores already provide the pull queue.
// Instead, every FLUSH_BATCH completed groups trigger a flush chained
// onto the previous one (never two flushes at once),
// so the detector queues stay saturated the whole run and a killed
// run still keeps most of its cache progress (spec: a killed run
// resumes via the cache). Flush errors are swallowed — the cache is
// an optimization.
interface FlushChain {
  readonly noteComplete: () => void;
  /** Chained flushes dispatched so far. */
  readonly drain: () => Promise<void>;
  /** Unconditional final flush — its rejection is real (the caller
   * surfaces it as a safe `cache-flush-failed` when no primary error
   * beats it), unlike the batched best-effort flushes. */
  readonly final: () => Promise<void>;
}

interface FlushState {
  readonly completedGroups: number;
  readonly pendingFlush: Promise<void>;
}

const createFlushChain = (cache: CacheStore): FlushChain => {
  const cell = createStateCell<FlushState>({ completedGroups: 0, pendingFlush: Promise.resolve() });
  const flushSafe = (): Promise<void> =>
    cache.flush().catch(() => {
      /* best-effort cache — scan results stand */
    });
  return {
    noteComplete: () => {
      const state = cell.get();
      const completedGroups = state.completedGroups + 1;
      const pendingFlush =
        completedGroups % FLUSH_BATCH === 0
          ? state.pendingFlush.then(flushSafe)
          : state.pendingFlush;
      cell.set({ completedGroups, pendingFlush });
    },
    drain: () => cell.get().pendingFlush,
    // Serial with the batched chain — never two flushes at once.
    final: () => cell.get().pendingFlush.then(() => cache.flush()),
  };
};

export { emitIfFresh };

/** Group admission is bounded at 2 × Σ enabled stream limits: a wide
 * window would park every group inside a stream semaphore at once and
 * a stop could no longer leave groups unprocessed for resume (spec
 * dashboard-history-resume: "stop", "resume"). Inside the window the
 * per-stream semaphores still pace the detectors. */
const ADMISSION_FACTOR = 2;

const admissionCapacity = (scope: DispatchScope): number =>
  Math.max(
    1,
    scope.enabled.reduce((sum, d) => sum + streamLimit(scope.config.concurrency, d), 0) *
      ADMISSION_FACTOR,
  );

const settleGroups = async (
  results: readonly (Settled | undefined)[],
  flush: FlushChain,
  scope: DispatchScope,
): Promise<GroupScan[]> => {
  await flush.drain();
  const flushFailed = await flush.final().then(
    () => false,
    () => true,
  );
  if (scope.sinkCtl.signal.aborted) throw scope.sinkFailure.get();
  const rejectedScan = results.find(
    (result): result is PromiseRejectedResult => result?.status === "rejected",
  );
  if (rejectedScan !== undefined) {
    throw scope.failFast.get() ?? rejectedScan.reason;
  }
  if (flushFailed) throw new Error("cache-flush-failed");
  return results.flatMap((result) =>
    result?.status === "fulfilled" && result.value !== undefined ? [result.value] : [],
  );
};

/** One dispatch unit into the shared results array: admission slot,
 * shared batch call, then per-member settle in group order. */
interface UnitDispatch {
  readonly groups: readonly DedupeGroup[];
  readonly batchStreams: readonly BatchStream[];
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
  readonly run: RunMember;
  readonly filesSem: Semaphore;
  readonly admission: Semaphore;
  readonly scanResults: StateCell<ReadonlyMap<number, Settled>>;
}

const dispatchUnit = (indices: readonly number[], ctx: UnitDispatch): Promise<void> => {
  const members = indices.flatMap((index) => ctx.groups[index] ?? []);
  return ctx.admission
    .run(() =>
      runUnit({
        members,
        streams: ctx.batchStreams,
        piEligible: ctx.piEligible,
        scope: ctx.scope,
        run: ctx.run,
        filesSem: ctx.filesSem,
      }),
    )
    .then((settled) => {
      const entries = indices.flatMap((index, position): readonly [number, Settled][] => {
        const result = settled[position];
        return result === undefined ? [] : [[index, result]];
      });
      ctx.scanResults.set(new Map([...ctx.scanResults.get(), ...entries]));
    });
};

/** Shared setup for the main pass and the retry rounds: eligibility,
 * semaphores, flush chain, unit context and group commit. */
interface DispatchSetup {
  readonly ctx: UnitDispatch;
  readonly commit: GroupCommit;
  readonly flush: FlushChain;
}

const createUnitContext = (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
  commit: GroupCommit,
): UnitDispatch => ({
  groups,
  batchStreams: batchStreamsOf(scope.enabled),
  piEligible: commit.piEligible,
  scope,
  run: (group, prescanned) => scanOneGroup({ group, scope, commit, prescanned }),
  filesSem: commit.filesSem,
  admission: createSemaphore(admissionCapacity(scope)),
  scanResults: createStateCell<ReadonlyMap<number, Settled>>(new Map()),
});

const dispatchSetup = (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
  persist: boolean,
): DispatchSetup => {
  const piEligible = piEligibleSet(groups, scope.config.piMaxFiles);
  const filesSem = createSemaphore(scope.config.concurrency.files);
  const flush = createFlushChain(scope.runDeps.cache);
  const commit: GroupCommit = {
    piEligible,
    noteComplete: () => flush.noteComplete(),
    persist,
    filesSem,
  };
  return { ctx: createUnitContext(groups, scope, commit), commit, flush };
};

const dispatchAllUnits = async (
  groups: readonly DedupeGroup[],
  setup: DispatchSetup,
  scope: DispatchScope,
): Promise<GroupScan[]> => {
  await Promise.all(
    planUnits({
      groups,
      streams: setup.ctx.batchStreams,
      piEligible: setup.ctx.piEligible,
      scope,
    }).map((indices) => dispatchUnit(indices, setup.ctx)),
  );
  const results = groups.map((_, index) => setup.ctx.scanResults.get().get(index));
  return settleGroups(results, setup.flush, scope);
};

/** Fan-out across dispatch units inside the admission semaphore, then
 * settle ordering: chained flushes → sink failure → first rejection → the
 * fulfilled scans (in group order). */
export const runGroups = async (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
  options: { readonly persistCompleted?: boolean } = {},
): Promise<GroupScan[]> => {
  const persist = options.persistCompleted !== false;
  const setup = dispatchSetup(groups, scope, persist);
  const scans = await dispatchAllUnits(groups, setup, scope);
  const retried = await retryErrorGroups({
    groups,
    scans,
    enabled: scope.enabled,
    control: scope,
    runner: createRetryRunner(scope, setup.commit),
  });
  if (retried.some((scan, index) => scan !== scans[index])) {
    await setup.flush.final().catch(() => {
      throw new Error("cache-flush-failed");
    });
  }
  return retried;
};
