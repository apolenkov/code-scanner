import { HistoryOwnershipError } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import type { AddStreamRequest } from "../cache-warning/dto.js";
import { ossToolsOf } from "../resume/resume.js";
import type { RunManager } from "../resume/run-operations.js";
import type { LocalJob, PreparedAddStream } from "../resume/run-operations.js";
import {
  closeBuiltDetectors,
  createLocalJob,
  failUnstartedJob,
  throwBusy,
} from "../resume/run-operations.js";
import { createPendingBuilds, type PendingBuilds } from "../sse/stream-input.js";
import { completedResultsForAdd, completedResultsForRetry } from "../sse/stream-retry.js";
import { launchAddedStream, type StreamLaunchOptions } from "./add-stream-launch.js";
import type { UiAddStreamOperationOptions } from "./add-stream-prepare.js";
import { prepareAddStream } from "./add-stream-prepare.js";
import type { AddStreamMode } from "./add-stream-validate.js";

export type { UiAddStreamOperationOptions } from "./add-stream-prepare.js";

const openAddJob = (dependencies: UiAddStreamOperationOptions, scanId: string) => {
  const job = createLocalJob(dependencies.now);
  const central = dependencies.openRun(job.controller, scanId);
  job.setOwnerToken(central.owner);
  dependencies.jobs.set(scanId, job);
  return { job, central };
};

interface ClearSkippedInput {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly prepared: PreparedAddStream;
  readonly request: AddStreamRequest;
  readonly central: CentralRun;
}

/** Clears the stream's skipped flag before its retry job opens — a
 * cleared flag with no job still recovers correctly (the next ordinary
 * resume picks the stream up with its stored tails). */
const clearSkippedForRetry = ({
  dependencies,
  prepared,
  request,
  central,
}: ClearSkippedInput): void => {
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

interface LaunchOptionsInput {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly prepared: PreparedAddStream;
  readonly request: AddStreamRequest;
  readonly mode: AddStreamMode;
}

const launchOptionsFor = ({
  dependencies,
  prepared,
  request,
  mode,
}: LaunchOptionsInput): StreamLaunchOptions => {
  const store = dependencies.options.store;
  if (mode === "add") {
    return {
      tools: request.ossTools,
      completedFor: completedResultsForAdd({
        store,
        scanId: prepared.scan.id,
        runs: prepared.runs,
      }),
      silent: false,
    };
  }
  // A tail retry re-runs the saved tool subset — a different subset
  // would key another stream and resume nothing.
  return {
    tools: ossToolsOf(prepared.savedRequest.ossTools),
    completedFor: completedResultsForRetry({
      store,
      scanId: prepared.scan.id,
      scan: prepared.scan,
      savedDetectors: prepared.savedRequest.detectors,
      runs: prepared.runs,
    }),
    silent: true,
  };
};

interface StreamJobRun {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly scanId: string;
  readonly request: AddStreamRequest;
  readonly mode: AddStreamMode;
}

interface PrepareAndLaunchInput extends StreamJobRun {
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly built: PendingBuilds;
  readonly transferred: StateCell<boolean>;
}

const prepareAndLaunch = ({
  dependencies,
  scanId,
  request,
  central,
  job,
  built,
  transferred,
  mode,
}: PrepareAndLaunchInput): Promise<{ readonly jobId: number; readonly done: Promise<void> }> =>
  prepareAddStream({ dependencies, scanId, request, mode }).then((prepared) => {
    if (mode === "retry") {
      clearSkippedForRetry({ dependencies, prepared, request, central });
    }
    return launchAddedStream({
      deps: dependencies,
      prepared,
      request,
      central,
      job,
      built,
      transferred,
      options: launchOptionsFor({ dependencies, prepared, request, mode }),
    });
  });

interface CleanupStreamJobInput {
  readonly dependencies: UiAddStreamOperationOptions;
  readonly scanId: string;
  readonly job: LocalJob;
  readonly central: CentralRun;
  readonly built: PendingBuilds;
  readonly transferred: StateCell<boolean>;
}

const cleanupStreamJob = async ({
  dependencies,
  scanId,
  job,
  central,
  built,
  transferred,
}: CleanupStreamJobInput): Promise<void> => {
  await closeBuiltDetectors(built.get().base);
  await closeBuiltDetectors(built.get().added);
  if (transferred.get()) return;
  // Preparation failed after early registration: release subscribers
  // with a terminal event before the job disappears.
  failUnstartedJob(job, dependencies.now());
  dependencies.jobs.delete(scanId);
  central.close();
};

/** Shared job skeleton for add-stream and tail retry: early
 * registration, preparation, launch, and unstarted-job cleanup. */
export const runStreamJob = async ({
  dependencies,
  scanId,
  request,
  mode,
}: StreamJobRun): Promise<{ readonly jobId: number; readonly done: Promise<void> }> => {
  if (dependencies.jobs.has(scanId)) {
    throwBusy();
  }
  const { job, central } = openAddJob(dependencies, scanId);
  const built = createPendingBuilds();
  const transferred = createStateCell(false);
  try {
    return await prepareAndLaunch({
      dependencies,
      scanId,
      request,
      central,
      job,
      built,
      transferred,
      mode,
    });
  } finally {
    await cleanupStreamJob({ dependencies, scanId, job, central, built, transferred });
  }
};

export const createUiAddStreamOperation =
  (dependencies: UiAddStreamOperationOptions): RunManager["addStream"] =>
  async (scanId, request) => {
    const { jobId } = await runStreamJob({ dependencies, scanId, request, mode: "add" });
    return { jobId };
  };
