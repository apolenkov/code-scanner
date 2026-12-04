// Group dispatch machinery for runScan: admission semaphore, per-group
// task (stop gate → scanGroup → progress → group-completed sink → flush
// note) and the chained cache-flush chain. Split from
// scan-orchestrator.ts — dispatch mechanics, not phase composition.

import type { CacheStore } from "./cache.port.js";
import type { Detector } from "./detector.port.js";
import type { RunMember, Settled } from "./scan-pack.js";
import { runUnit } from "./scan-pack.js";
import type { BatchStream } from "./scan-pack-plan.js";
import { batchStreamsOf, planUnits } from "./scan-pack-plan.js";
import { streamLimit } from "./scan-pipeline.js";
import type { ProgressTracker } from "./scan-progress.js";
import { retryErrorGroups } from "./scan-retry.js";
import type { GroupCommit } from "./scan-retry-runner.js";
import {
  createRetryRunner,
  emitIfFresh,
  scanOneGroup,
} from "./scan-retry-runner.js";
import type { StopController } from "./scan-stop-controller.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanConfig,
  ScanDeps,
  SemMap,
} from "./scan-types.js";
import type { Semaphore } from "./semaphore.js";
import { createSemaphore } from "./semaphore.js";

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
  readonly sinkFailure: { error: unknown };
  /** Fail-fast: the first internal group error aborts the run's
   * detector signal (cancelling in-flight work) and gates every group
   * not yet dispatched. `failFast.error` keeps the first cause. */
  readonly failCtl: AbortController;
  readonly failFast: { error: unknown };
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
  new Set(
    groups.slice(0, piMaxFiles ?? groups.length).map((g) => g.canonical.path),
  );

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

const createFlushChain = (cache: CacheStore): FlushChain => {
  // eslint-disable-next-line no-restricted-syntax -- completion counter, bounded by group count
  let completedGroups = 0;
  // eslint-disable-next-line no-restricted-syntax -- serial flush chain; reassigned per trigger
  let pendingFlush: Promise<void> = Promise.resolve();
  const flushSafe = (): Promise<void> =>
    cache.flush().catch(() => {
      /* best-effort cache — scan results stand */
    });
  return {
    noteComplete: () => {
      completedGroups += 1;
      if (completedGroups % FLUSH_BATCH === 0) {
        pendingFlush = pendingFlush.then(flushSafe);
      }
    },
    drain: () => pendingFlush,
    // Serial with the batched chain — never two flushes at once.
    final: () => pendingFlush.then(() => cache.flush()),
  };
};

export { emitIfFresh };

/** Group admission is bounded at 2 × Σ enabled stream limits: a wide
 * window would park every group inside a stream semaphore at once and
 * a stop could no longer leave groups unprocessed for resume (spec
 * dashboard-history: "stop", "resume"). Inside the window the
 * per-stream semaphores still pace the detectors. */
const ADMISSION_FACTOR = 2;

const admissionCapacity = (scope: DispatchScope): number =>
  Math.max(
    1,
    scope.enabled.reduce(
      (sum, d) => sum + streamLimit(scope.config.concurrency, d),
      0,
    ) * ADMISSION_FACTOR,
  );

const settleGroups = async (
  results: PromiseSettledResult<GroupScan | undefined>[],
  flush: FlushChain,
  scope: DispatchScope,
): Promise<GroupScan[]> => {
  await flush.drain();
  const flushFailed = await flush.final().then(
    () => false,
    () => true,
  );
  if (scope.sinkCtl.signal.aborted) throw scope.sinkFailure.error;
  const rejectedScan = results.find((result) => result.status === "rejected");
  if (rejectedScan !== undefined) {
    throw scope.failFast.error ?? rejectedScan.reason;
  }
  if (flushFailed) throw new Error("cache-flush-failed");
  return results.flatMap((result) =>
    result.status === "fulfilled" && result.value !== undefined
      ? [result.value]
      : [],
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
  readonly scanResults: Settled[];
}

const dispatchUnit = (
  indices: readonly number[],
  ctx: UnitDispatch,
): Promise<void> => {
  const members = indices.flatMap((index) => ctx.groups[index] ?? []);
  return ctx.admission
    .run(() =>
      runUnit(
        members,
        ctx.batchStreams,
        ctx.piEligible,
        ctx.scope,
        ctx.run,
        ctx.filesSem,
      ),
    )
    .then((settled) => {
      for (const [position, index] of indices.entries()) {
        const result = settled[position];
        if (result !== undefined) ctx.scanResults[index] = result;
      }
    });
};

/** Shared setup for the main pass and the retry rounds: eligibility,
 * semaphores, flush chain, unit context and group commit. */
interface DispatchSetup {
  readonly ctx: UnitDispatch;
  readonly commit: GroupCommit;
  readonly flush: FlushChain;
}

const dispatchSetup = (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
  persist: boolean,
): DispatchSetup => {
  const piEligible = piEligibleSet(groups, scope.config.piMaxFiles);
  const admission = createSemaphore(admissionCapacity(scope));
  const filesSem = createSemaphore(scope.config.concurrency.files);
  const flush = createFlushChain(scope.runDeps.cache);
  const batchStreams = batchStreamsOf(scope.enabled);
  const commit: GroupCommit = {
    piEligible,
    noteComplete: () => flush.noteComplete(),
    persist,
    filesSem,
  };
  const run: RunMember = (group, prescanned) =>
    scanOneGroup(group, scope, commit, prescanned);
  const scanResults: Settled[] = [];
  const ctx: UnitDispatch = {
    groups,
    batchStreams,
    piEligible,
    scope,
    run,
    filesSem,
    admission,
    scanResults,
  };
  return { ctx, commit, flush };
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
  await Promise.all(
    planUnits(groups, setup.ctx.batchStreams, setup.ctx.piEligible, scope).map(
      (indices) => dispatchUnit(indices, setup.ctx),
    ),
  );
  const scans = await settleGroups(setup.ctx.scanResults, setup.flush, scope);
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
