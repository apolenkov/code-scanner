// Post-pass retry of errored streams (dashboard gate control). After the
// main pass, groups where a non-skipped stream ended `error` are re-run
// for that stream only, up to `maxAttempts` rounds with a `2s × attempt`
// pause between rounds. Skipped streams are never retried. Error outcomes
// are never cached, so every round really re-calls the detector.

import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { Detector } from "../ports/detector.port.js";
import type { StopController } from "../scan-control/scan-stop-controller.js";
import { isStreamSkipped } from "../scan-control/scan-stream-control.js";
import type {
  DedupeGroup,
  GroupScan,
  ScanDeps,
  StreamRetryAttempt,
} from "../scan-result/scan-types.js";
import { createStateCell } from "../shared/state-cell.js";
import { mergeGroupScan } from "./scan-retry-merge.js";

/** Pause between retry rounds: 2 s times the 1-based attempt number. */
const RETRY_PAUSE_MS = 2000;

const readMaxAttempts = (deps: ScanDeps): number => {
  const raw = deps.streamRetry?.maxAttempts;
  return typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : 0;
};

const sleepMs = (deps: ScanDeps, ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const cancel = createStateCell<(() => void) | undefined>(undefined);
    const done = (): void => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = (): void => {
      cancel.get()?.();
      done();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    cancel.set(deps.setTimer?.(done, ms));
    if (cancel.get() === undefined) done();
  });

/** Streams of one group still needing a retry round. */
const errorStreamsOf = (
  scan: GroupScan,
  enabled: ReadonlyMap<DetectorId, Detector>,
  deps: ScanDeps,
): readonly Detector[] =>
  [...scan.perStream]
    .filter(([id, status]) => status === "error" && !isStreamSkipped(deps, id))
    .flatMap(([id]) => {
      const detector = enabled.get(id);
      return detector === undefined ? [] : [detector];
    });

interface PendingRetriesRequest {
  readonly groups: readonly DedupeGroup[];
  readonly scans: readonly GroupScan[];
  readonly enabled: ReadonlyMap<DetectorId, Detector>;
  readonly deps: ScanDeps;
}

const pendingRetries = (
  request: PendingRetriesRequest,
): ReadonlyMap<number, readonly Detector[]> => {
  const entries = request.scans.flatMap((scan, index) => {
    if (request.groups[index] === undefined) return [];
    const detectors = errorStreamsOf(scan, request.enabled, request.deps);
    return detectors.length === 0 ? [] : [[index, detectors] as const];
  });
  return new Map(entries);
};

interface NotifyRoundRequest {
  readonly deps: ScanDeps;
  readonly pending: ReadonlyMap<number, readonly Detector[]>;
  readonly attempt: number;
  readonly maxAttempts: number;
}

const notifyRound = (request: NotifyRoundRequest): void => {
  const ids = Array.from(
    new Set(
      [...request.pending.values()].flatMap((detectors) =>
        detectors.map((detector) => detector.id),
      ),
    ),
  );
  ids.forEach((stream) => {
    const note: StreamRetryAttempt = {
      stream,
      attempt: request.attempt,
      maxAttempts: request.maxAttempts,
    };
    request.deps.streamRetry?.onRetryAttempt?.(note);
  });
};

/** The slice of dispatch state one retry round needs — structurally met
 * by DispatchScope, so no import of the dispatch module is required. */
interface RetryControl {
  readonly runDeps: ScanDeps;
  readonly stop: StopController;
  readonly hasFailed: () => boolean;
  readonly hasSinkFailed: () => boolean;
}

export interface RetryBatch {
  readonly groups: readonly DedupeGroup[];
  readonly detectors: readonly Detector[];
  readonly attempt: number;
}

/** Group re-run without side effects plus the finished-group commit. */
export interface RetryRunner {
  readonly runGroups: (
    batch: RetryBatch,
    finish: (group: DedupeGroup, scan: GroupScan) => void,
  ) => Promise<void>;
  readonly finishGroup: (group: DedupeGroup, scan: GroupScan) => void;
}

const isHalted = (control: RetryControl): boolean =>
  control.runDeps.signal?.aborted === true ||
  control.hasFailed() ||
  control.hasSinkFailed() ||
  control.stop.check() !== undefined;

interface RoundRequest {
  readonly attempt: number;
  readonly groups: readonly DedupeGroup[];
  readonly pending: ReadonlyMap<number, readonly Detector[]>;
  readonly control: RetryControl;
  readonly runner: RetryRunner;
}

interface RetryCohort {
  readonly detectors: readonly Detector[];
  readonly indices: number[];
}

/** A pack can contain only groups that need the same streams retried. */
const retryCohorts = (pending: RoundRequest["pending"]): readonly RetryCohort[] => {
  const cohorts = new Map<string, RetryCohort>();
  for (const [index, detectors] of pending) {
    const key = JSON.stringify(
      detectors.map((detector) => detector.id).toSorted((left, right) => left.localeCompare(right)),
    );
    const prior = cohorts.get(key);
    if (prior === undefined) cohorts.set(key, { detectors, indices: [index] });
    else prior.indices.push(index);
  }
  return [...cohorts.values()];
};

const retryCohort = async (
  cohort: RetryCohort,
  request: RoundRequest,
  scans: Map<number, GroupScan>,
): Promise<void> => {
  const indices = new Map<DedupeGroup, number>();
  cohort.indices.forEach((index) => {
    const group = request.groups[index];
    if (group !== undefined && scans.has(index)) indices.set(group, index);
  });
  const retried = new Set(cohort.detectors.map((detector) => detector.id));
  await request.runner.runGroups(
    { groups: [...indices.keys()], detectors: cohort.detectors, attempt: request.attempt },
    (group, partial) => {
      const index = indices.get(group);
      if (index === undefined) return;
      const base = scans.get(index);
      if (base === undefined) return;
      const updated = mergeGroupScan(base, partial, retried);
      request.runner.finishGroup(group, updated);
      scans.set(index, updated);
    },
  );
};

const runRound = async (
  merged: readonly GroupScan[],
  request: RoundRequest,
): Promise<GroupScan[]> => {
  const scans = new Map(merged.map((scan, index) => [index, scan]));
  if (isHalted(request.control)) return [...merged];
  // Wait for all admitted work before surfacing a failure: no late round may
  // keep writing history after the caller has handled the error.
  const settled = await Promise.allSettled(
    retryCohorts(request.pending).map((cohort) => retryCohort(cohort, request, scans)),
  );
  const rejected = settled.find((result) => result.status === "rejected");
  if (rejected !== undefined) throw rejected.reason;
  return merged.map((scan, index) => scans.get(index) ?? scan);
};

interface AttemptContext {
  readonly groups: readonly DedupeGroup[];
  readonly byId: ReadonlyMap<DetectorId, Detector>;
  readonly control: RetryControl;
  readonly runner: RetryRunner;
  readonly maxAttempts: number;
}

const runAttempt = async (
  attempt: number,
  merged: readonly GroupScan[],
  context: AttemptContext,
): Promise<readonly GroupScan[]> => {
  if (attempt > context.maxAttempts) return merged;
  const pending = pendingRetries({
    groups: context.groups,
    scans: merged,
    enabled: context.byId,
    deps: context.control.runDeps,
  });
  if (pending.size === 0) return merged;
  await sleepMs(context.control.runDeps, RETRY_PAUSE_MS * attempt, context.control.stop.signal);
  if (isHalted(context.control)) return merged;
  notifyRound({
    deps: context.control.runDeps,
    pending,
    attempt,
    maxAttempts: context.maxAttempts,
  });
  const next = await runRound(merged, {
    attempt,
    groups: context.groups,
    pending,
    control: context.control,
    runner: context.runner,
  });
  return runAttempt(attempt + 1, next, context);
};

/** Re-runs errored groups stream-by-stream until they check out or the
 * rounds run out. Returns the merged per-group results. */
export const retryErrorGroups = async (args: {
  readonly groups: readonly DedupeGroup[];
  readonly scans: readonly GroupScan[];
  readonly enabled: readonly Detector[];
  readonly control: RetryControl;
  readonly runner: RetryRunner;
}): Promise<GroupScan[]> => {
  const { groups, enabled, control, runner } = args;
  const maxAttempts = readMaxAttempts(control.runDeps);
  if (maxAttempts === 0) return [...args.scans];
  const context: AttemptContext = {
    groups,
    byId: new Map(enabled.map((detector) => [detector.id, detector])),
    control,
    runner,
    maxAttempts,
  };
  const merged = [...args.scans];
  const final = await runAttempt(1, merged, context);
  return [...final];
};
