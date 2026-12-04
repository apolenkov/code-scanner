import { realpath } from "node:fs/promises";

import type { ScanRecord } from "@codescan/history";
import { HistoryOwnershipError } from "@codescan/history";

import type { CentralRun } from "./central-history.js";
import {
  launchAddedStream,
  type StreamLaunchOptions,
} from "./ui-add-stream-launch.js";
import {
  type AddStreamMode,
  assertStreamRequest,
  requireSavedRequest,
  requireStoredScan,
} from "./ui-add-stream-validate.js";
import { checkDrift } from "./ui-drift.js";
import type { AddStreamRequest } from "./ui-dto.js";
import { ossToolsOf, readTrackedManifestForScan } from "./ui-resume.js";
import type { RunManager } from "./ui-run-operations.js";
import type {
  AddStreamDeps,
  LocalJob,
  PendingBuilds,
  PreparedAddStream,
} from "./ui-run-operations.js";
import {
  closeBuiltDetectors,
  createLocalJob,
  failUnstartedJob,
  manifestEntriesForTarget,
  throwBusy,
} from "./ui-run-operations.js";
import {
  completedResultsForAdd,
  completedResultsForRetry,
} from "./ui-stream-retry.js";
import { resolveUiInput } from "./ui-streams.js";

interface UiAddStreamOperationOptions extends AddStreamDeps {
  readonly openRun: (controller: AbortController, scanId: string) => CentralRun;
}

export type { UiAddStreamOperationOptions };

const resolveAddInput = (
  dependencies: UiAddStreamOperationOptions,
  scan: ScanRecord,
  savedRequest: NonNullable<ScanRecord["request"]>,
) =>
  resolveUiInput(
    scan.targetDir,
    savedRequest.streams,
    {
      targetDir: scan.targetDir,
      streams: savedRequest.streams,
    },
    dependencies.env,
    dependencies.dataDir,
    dependencies.options.inputDeps,
  );

const driftAck = (
  request: Pick<AddStreamRequest, "acknowledgeDrift">,
): Pick<AddStreamRequest, "acknowledgeDrift"> =>
  request.acknowledgeDrift === undefined
    ? {}
    : { acknowledgeDrift: request.acknowledgeDrift };

const prepareAddStream = async (
  dependencies: UiAddStreamOperationOptions,
  scanId: string,
  request: AddStreamRequest,
  mode: AddStreamMode,
): Promise<PreparedAddStream> => {
  const { options } = dependencies;
  const store = options.store;
  const scan = requireStoredScan(store, scanId, mode);
  const savedRequest = requireSavedRequest(scan);
  const manifest = readTrackedManifestForScan(
    scanId,
    store,
    options.readTrackedManifest,
  );
  const runs = store.scanRuns(scanId);
  assertStreamRequest(store, scanId, scan, runs, request, mode);
  const input = await resolveAddInput(dependencies, scan, savedRequest);
  const targetDir = await realpath(input.targetDir);
  const entries = manifestEntriesForTarget(targetDir, manifest);
  const storedPaths = entries.map((entry) => entry.path);
  const drift = await checkDrift(
    scan,
    targetDir,
    storedPaths,
    driftAck(request),
  );
  const saved = new Set(storedPaths);
  return {
    scan,
    savedRequest,
    runs,
    input,
    targetDir,
    entries,
    saved,
    drift,
  };
};

const openAddJob = (
  dependencies: UiAddStreamOperationOptions,
  scanId: string,
) => {
  const job = createLocalJob(dependencies.now);
  const central = dependencies.openRun(job.controller, scanId);
  job.ownerToken = central.owner;
  dependencies.jobs.set(scanId, job);
  return { job, central };
};

/** Clears the stream's skipped flag before its retry job opens — a
 * cleared flag with no job still recovers correctly (the next ordinary
 * resume picks the stream up with its stored tails). */
const clearSkippedForRetry = (
  dependencies: UiAddStreamOperationOptions,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
  central: CentralRun,
): void => {
  const skipped = prepared.scan.streamState?.skipped ?? [];
  if (!skipped.includes(request.detectorId)) return;
  try {
    dependencies.options.store.setStreamSkipped(
      prepared.scan.id,
      skipped.filter((stream) => stream !== request.detectorId),
      central.owner,
    );
  } catch (error) {
    if (error instanceof HistoryOwnershipError) {
      throwBusy();
    }
    throw error;
  }
};

const launchOptionsFor = (
  dependencies: UiAddStreamOperationOptions,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
  mode: AddStreamMode,
): StreamLaunchOptions => {
  const store = dependencies.options.store;
  if (mode === "add") {
    return {
      tools: request.ossTools,
      completedFor: completedResultsForAdd(
        store,
        prepared.scan.id,
        prepared.runs,
      ),
      silent: false,
    };
  }
  // A tail retry re-runs the saved tool subset — a different subset
  // would key another stream and resume nothing.
  return {
    tools: ossToolsOf(prepared.savedRequest.ossTools),
    completedFor: completedResultsForRetry(
      store,
      prepared.scan,
      prepared.savedRequest.detectors,
      prepared.runs,
    ),
    silent: true,
  };
};

const prepareAndLaunch = (
  dependencies: UiAddStreamOperationOptions,
  scanId: string,
  request: AddStreamRequest,
  central: CentralRun,
  job: LocalJob,
  built: PendingBuilds,
  state: { transferred: boolean },
  mode: AddStreamMode,
): Promise<{ readonly jobId: number; readonly done: Promise<void> }> =>
  prepareAddStream(dependencies, scanId, request, mode).then((prepared) => {
    if (mode === "retry") {
      clearSkippedForRetry(dependencies, prepared, request, central);
    }
    return launchAddedStream(
      dependencies,
      prepared,
      request,
      central,
      job,
      built,
      state,
      launchOptionsFor(dependencies, prepared, request, mode),
    );
  });

/** Shared job skeleton for add-stream and tail retry: early
 * registration, preparation, launch, and unstarted-job cleanup. */
export const runStreamJob = async (
  dependencies: UiAddStreamOperationOptions,
  scanId: string,
  request: AddStreamRequest,
  mode: AddStreamMode,
): Promise<{ readonly jobId: number; readonly done: Promise<void> }> => {
  const { jobs } = dependencies;
  if (jobs.has(scanId)) {
    throwBusy();
  }
  const { job, central } = openAddJob(dependencies, scanId);
  const built: PendingBuilds = {
    base: undefined,
    added: undefined,
  };
  const state = { transferred: false };
  try {
    return await prepareAndLaunch(
      dependencies,
      scanId,
      request,
      central,
      job,
      built,
      state,
      mode,
    );
  } finally {
    await closeBuiltDetectors(built.base);
    await closeBuiltDetectors(built.added);
    if (!state.transferred) {
      // Preparation failed after early registration: release subscribers
      // with a terminal event before the job disappears.
      failUnstartedJob(job, dependencies.now());
      jobs.delete(scanId);
      central.close();
    }
  }
};

export const createUiAddStreamOperation =
  (dependencies: UiAddStreamOperationOptions): RunManager["addStream"] =>
  async (scanId, request) => {
    const { jobId } = await runStreamJob(dependencies, scanId, request, "add");
    return { jobId };
  };
