import type { HistoryStore } from "@codescan/history";

import type { CentralRun } from "./central-history.js";
import { CentralHistoryError, openCentralRun } from "./central-history.js";
import { createUiAddStreamOperation } from "./ui-add-stream.js";
import { UiApiError } from "./ui-api.js";
import type { StartScanRequest } from "./ui-dto.js";
import { historyProgress, subscribeToForeignRun } from "./ui-foreign-run.js";
import {
  createFinishSkipped,
  createRetryStream,
  createSkipStream,
  createUiStreamRetryOperation,
} from "./ui-gate-ops.js";
import { assertScanTarget } from "./ui-preflight.js";
import type { RunManager } from "./ui-run-operations.js";
import type {
  AddStreamDeps,
  LocalJob,
  UiRunManagerOptions,
} from "./ui-run-operations.js";
import {
  createLocalJob,
  createUiExportOperation,
  createUiStopOperation,
  failUnstartedJob,
  managerScalars,
} from "./ui-run-operations.js";
import { createShutdown } from "./ui-run-shutdown.js";
import { createUiPrepareOperation } from "./ui-scan-prepare.js";
import type { QueueStartHooks } from "./ui-scan-queue.js";
import { UiPersistentScanQueue } from "./ui-scan-queue.js";
import { closeFailedStart } from "./ui-start-failure.js";
import { deadlineFor } from "./ui-streams.js";

export { createUiDriftProbe } from "./ui-drift.js";

const PREFLIGHT_FAILED = "preflight-failed";
const MANAGER_UNAVAILABLE = "run-manager-unavailable";
const SHUTTING_DOWN_MESSAGE = "the run manager is shutting down";

const centralError = (error: unknown): UiApiError =>
  error instanceof CentralHistoryError && error.reason === "busy"
    ? new UiApiError("scan-already-running", "another scan is already running")
    : new UiApiError(
        MANAGER_UNAVAILABLE,
        "central scan history is unavailable",
      );

interface ManagerDeps {
  readonly lifecycle: { closed: boolean };
  readonly store: HistoryStore;
  readonly historyPath: string | undefined;
  readonly now: () => number;
  readonly staleMs: number;
  readonly pollIntervalMs: number;
  readonly jobs: Map<string, LocalJob>;
  readonly retryAttempts: number;
  readonly openRun: (
    controller: AbortController,
    scanId?: string,
    queueTicketId?: string,
  ) => CentralRun;
  readonly prepare: (
    request: StartScanRequest,
    central: CentralRun,
    job: LocalJob,
  ) => Promise<void>;
  readonly addStream: RunManager["addStream"];
  readonly skipStream: RunManager["skipStream"];
  readonly retryStream: RunManager["retryStream"];
  readonly finishSkipped: RunManager["finishSkipped"];
}

const createOpenRun =
  (historyPath: string | undefined) =>
  (
    controller: AbortController,
    scanId?: string,
    queueTicketId?: string,
  ): CentralRun => {
    try {
      return openCentralRun(controller, {
        ...(historyPath === undefined ? {} : { historyPath }),
        ...(scanId === undefined ? {} : { scanId }),
        ...(queueTicketId === undefined ? {} : { queueTicketId }),
      });
    } catch (error) {
      throw centralError(error);
    }
  };

const createStart =
  (deps: ManagerDeps, hooks?: QueueStartHooks): RunManager["start"] =>
  async (request) => {
    deadlineFor(request.deadlineAt, deps.now);
    await assertScanTarget(request.targetDir);
    assertServing(deps.lifecycle);
    hooks?.beforeAcquire();
    const job = createLocalJob(deps.now);
    const central = deps.openRun(
      job.controller,
      request.resumeFrom,
      hooks?.ticketId,
    );
    job.ownerToken = central.owner;
    deps.jobs.set(central.scanId, job);
    hooks?.acquired(() => job.controller.abort());
    try {
      await deps.prepare(request, central, job);
      return { id: central.scanId };
    } catch (error) {
      deps.jobs.delete(central.scanId);
      try {
        if (hooks !== undefined && !deps.lifecycle.closed)
          deps.store.scanQueue.fail(
            hooks.ticketId,
            "preflight-failed",
            deps.staleMs,
            central.owner,
          );
      } finally {
        closeFailedStart(central, deps.store);
        failUnstartedJob(job, deps.now());
      }
      if (error instanceof UiApiError) throw error;
      if (error instanceof CentralHistoryError) throw centralError(error);
      throw new UiApiError(PREFLIGHT_FAILED, "scan preparation failed", {
        reason: PREFLIGHT_FAILED,
      });
    }
  };

const assertServing = (lifecycle: ManagerDeps["lifecycle"]): void => {
  if (lifecycle.closed) {
    throw new UiApiError(MANAGER_UNAVAILABLE, SHUTTING_DOWN_MESSAGE);
  }
};

const createProgress =
  (deps: ManagerDeps): RunManager["progress"] =>
  (scanId) =>
    deps.jobs.get(scanId)?.progress ??
    historyProgress(deps.store, scanId, deps.now, deps.staleMs);

const createSubscribe =
  (deps: ManagerDeps): RunManager["subscribe"] =>
  (scanId, listener) => {
    const local = deps.jobs.get(scanId);
    if (local !== undefined) {
      local.listeners.add(listener);
      return () => local.listeners.delete(listener);
    }
    return subscribeToForeignRun(
      deps.store,
      scanId,
      deps.now,
      deps.staleMs,
      deps.pollIntervalMs,
      listener,
    );
  };

/** Shared operation wiring for scan preparation and stream jobs. */
interface StreamOperations {
  readonly prepare: ManagerDeps["prepare"];
  readonly addStream: ManagerDeps["addStream"];
  readonly skipStream: ManagerDeps["skipStream"];
  readonly retryStream: ManagerDeps["retryStream"];
  readonly finishSkipped: ManagerDeps["finishSkipped"];
}

const createStreamOperations = (
  ops: AddStreamDeps & { readonly openRun: ManagerDeps["openRun"] },
  jobs: Map<string, LocalJob>,
  store: HistoryStore,
  lifecycle: ManagerDeps["lifecycle"],
): StreamOperations => {
  const streamOps = { ...ops };
  const gateRetry = createUiStreamRetryOperation(streamOps);
  const gateDeps = { store, jobs, retry: gateRetry, lifecycle };
  return {
    prepare: createUiPrepareOperation(ops),
    addStream: createUiAddStreamOperation(streamOps),
    skipStream: createSkipStream(gateDeps),
    retryStream: createRetryStream(gateDeps),
    finishSkipped: createFinishSkipped(gateDeps),
  };
};

const createManagerDeps = (
  options: UiRunManagerOptions,
  env: NodeJS.ProcessEnv,
  jobs: Map<string, LocalJob>,
): ManagerDeps => {
  const scalars = managerScalars(options, env);
  const openRun = createOpenRun(scalars.historyPath);
  const ops = { options, env, jobs, ...scalars, openRun };
  const lifecycle = { closed: false };
  return {
    lifecycle,
    store: options.store,
    historyPath: scalars.historyPath,
    now: scalars.now,
    staleMs: scalars.staleMs,
    pollIntervalMs: scalars.pollIntervalMs,
    jobs,
    retryAttempts: scalars.retryAttempts,
    openRun,
    ...createStreamOperations(ops, jobs, options.store, lifecycle),
  };
};

const uiRunManager = (deps: ManagerDeps): RunManager => ({
  start: createStart(deps),
  stop: createUiStopOperation(deps),
  addStream: async (scanId, request) => {
    assertServing(deps.lifecycle);
    return deps.addStream(scanId, request);
  },
  skipStream: (scanId, stream) => deps.skipStream(scanId, stream),
  retryStream: async (scanId, request) => {
    assertServing(deps.lifecycle);
    return deps.retryStream(scanId, request);
  },
  finishSkipped: async (scanId) => {
    assertServing(deps.lifecycle);
    return deps.finishSkipped(scanId);
  },
  retryMaxAttempts: deps.retryAttempts,
  retryAttempts: (scanId) => deps.jobs.get(scanId)?.retryAttempts,
  exportReport: createUiExportOperation(deps.store, deps.historyPath),
  progress: createProgress(deps),
  subscribe: createSubscribe(deps),
});

export interface UiRunManager extends RunManager {
  readonly queue: NonNullable<RunManager["queue"]>;
  /** Abort every local job and wait (bounded) until each has flushed its
   * cache, finished its history run and released the central lease.
   * Throws when jobs remain after the 30 s window — their leases may
   * still be held and the next scan can report `scan-already-running`. */
  readonly shutdown: () => Promise<void>;
}

/** Live dashboard operations. SQLite lock/run state handles jobs owned by
 * another `code-scanner ui` process; the local map adds precise progress. */
export const createUiRunManager = (
  options: UiRunManagerOptions,
): UiRunManager => {
  const env = { ...(options.env ?? process.env) };
  const jobs = new Map<string, LocalJob>();
  const deps = createManagerDeps(options, env, jobs);
  const queue = new UiPersistentScanQueue({
    ...deps,
    start: (request, hooks) => createStart(deps, hooks)(request),
  });
  return {
    ...uiRunManager(deps),
    queue,
    shutdown: async () => {
      queue.shutdown();
      await createShutdown(deps)();
    },
  };
};
