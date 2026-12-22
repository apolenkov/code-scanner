import type { HistoryStore } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import { isCentralHistoryError, openCentralRun } from "../../central/history.js";
import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import { createUiAddStreamOperation } from "../add-stream/add-stream.js";
import { isUiApiError, UiApiError } from "../add-stream/api.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import { historyProgress, subscribeToForeignRun } from "../export/foreign-run.js";
import {
  createFinishSkipped,
  createRetryStream,
  createSkipStream,
  createUiStreamRetryOperation,
} from "../fs/gate-ops.js";
import { createMutableMap, type MutableMap } from "../lifecycle/mutable-collections.js";
import { assertScanTarget } from "../lifecycle/preflight.js";
import { createUiPrepareOperation } from "../scan-deps/scan-prepare.js";
import type { QueueStartHooks } from "../scan-deps/scan-queue.js";
import { createUiPersistentScanQueue } from "../scan-deps/scan-queue.js";
import { closeFailedStart } from "../sse/start-failure.js";
import { deadlineFor } from "../streams/streams.js";
import type { RunManager } from "./run-operations.js";
import type { AddStreamDeps, LocalJob, UiRunManagerOptions } from "./run-operations.js";
import {
  createLocalJob,
  createUiExportOperation,
  createUiStopOperation,
  failUnstartedJob,
  managerScalars,
} from "./run-operations.js";
import { createShutdown } from "./run-shutdown.js";

export { createUiDriftProbe } from "../cache-warning/drift.js";

const PREFLIGHT_FAILED = "preflight-failed";
const MANAGER_UNAVAILABLE = "run-manager-unavailable";
const SHUTTING_DOWN_MESSAGE = "the run manager is shutting down";

const centralError = (error: unknown): UiApiError => {
  if (isCentralHistoryError(error) && error.reason === "busy") {
    return new UiApiError("scan-already-running", "another scan is already running");
  }
  return new UiApiError(MANAGER_UNAVAILABLE, "central scan history is unavailable");
};

interface ManagerDeps {
  readonly lifecycle: StateCell<boolean>;
  readonly store: HistoryStore;
  readonly historyPath: string | undefined;
  readonly now: () => number;
  readonly staleMs: number;
  readonly pollIntervalMs: number;
  readonly jobs: MutableMap<string, LocalJob>;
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
  (controller: AbortController, scanId?: string, queueTicketId?: string): CentralRun => {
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

interface FailStartedInput {
  readonly deps: ManagerDeps;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly hooks: QueueStartHooks | undefined;
  readonly error: unknown;
}

const failStartedScan = ({ deps, central, job, hooks, error }: FailStartedInput): never => {
  deps.jobs.delete(central.scanId);
  try {
    if (hooks !== undefined && !deps.lifecycle.get()) {
      deps.store.scanQueue.fail(hooks.ticketId, "preflight-failed", deps.staleMs, central.owner);
    }
  } finally {
    closeFailedStart(central, deps.store);
    failUnstartedJob(job, deps.now());
  }
  if (isUiApiError(error)) throw error;
  if (isCentralHistoryError(error)) throw centralError(error);
  throw new UiApiError(PREFLIGHT_FAILED, "scan preparation failed", {
    reason: PREFLIGHT_FAILED,
  });
};

const createStart =
  (deps: ManagerDeps, hooks?: QueueStartHooks): RunManager["start"] =>
  async (request) => {
    deadlineFor(request.deadlineAt, deps.now);
    await assertScanTarget(request.targetDir);
    assertServing(deps.lifecycle);
    hooks?.beforeAcquire();
    const job = createLocalJob(deps.now);
    const central = deps.openRun(job.controller, request.resumeFrom, hooks?.ticketId);
    job.setOwnerToken(central.owner);
    deps.jobs.set(central.scanId, job);
    hooks?.acquired(() => {
      job.controller.abort();
    });
    try {
      await deps.prepare(request, central, job);
      return { id: central.scanId };
    } catch (error) {
      return failStartedScan({ deps, central, job, hooks, error });
    }
  };

const assertServing = (lifecycle: StateCell<boolean>): void => {
  if (lifecycle.get()) {
    throw new UiApiError(MANAGER_UNAVAILABLE, SHUTTING_DOWN_MESSAGE);
  }
};

const createProgress =
  (deps: ManagerDeps): RunManager["progress"] =>
  (scanId) =>
    deps.jobs.get(scanId)?.progress ??
    historyProgress(deps.store, scanId, { now: deps.now, staleMs: deps.staleMs });

const createSubscribe =
  (deps: ManagerDeps): RunManager["subscribe"] =>
  (scanId, listener) => {
    const local = deps.jobs.get(scanId);
    if (local !== undefined) {
      local.listeners.add(listener);
      return () => local.listeners.delete(listener);
    }
    return subscribeToForeignRun({
      store: deps.store,
      scanId,
      now: deps.now,
      staleMs: deps.staleMs,
      pollIntervalMs: deps.pollIntervalMs,
      listener,
    });
  };

/** Shared operation wiring for scan preparation and stream jobs. */
interface StreamOperations {
  readonly prepare: ManagerDeps["prepare"];
  readonly addStream: ManagerDeps["addStream"];
  readonly skipStream: ManagerDeps["skipStream"];
  readonly retryStream: ManagerDeps["retryStream"];
  readonly finishSkipped: ManagerDeps["finishSkipped"];
}

interface StreamOperationsInput {
  readonly ops: AddStreamDeps & { readonly openRun: ManagerDeps["openRun"] };
  readonly jobs: MutableMap<string, LocalJob>;
  readonly store: HistoryStore;
  readonly lifecycle: StateCell<boolean>;
}

const createStreamOperations = ({
  ops,
  jobs,
  store,
  lifecycle,
}: StreamOperationsInput): StreamOperations => {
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
  jobs: MutableMap<string, LocalJob>,
): ManagerDeps => {
  const scalars = managerScalars(options, env);
  const openRun = createOpenRun(scalars.historyPath);
  const ops = { options, env, jobs, ...scalars, openRun };
  const lifecycle = createStateCell(false);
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
    ...createStreamOperations({ ops, jobs, store: options.store, lifecycle }),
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
export const createUiRunManager = (options: UiRunManagerOptions): UiRunManager => {
  const env = { ...(options.env ?? process.env) };
  const jobs = createMutableMap<string, LocalJob>();
  const deps = createManagerDeps(options, env, jobs);
  const queue = createUiPersistentScanQueue({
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
