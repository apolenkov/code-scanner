import { streamKeyOf } from "@codescan/core";

import type { CentralRun } from "../../central/history.js";
import { createStateCell, type StateCell } from "../../state/state-cell.js";
import type { AddStreamRequest } from "../contract/dto.js";
import { ossToolsOf } from "../resume/resume.js";
import type { RunManager } from "../run-manager/run-operations.js";
import type { LocalJob, PreparedAddStream } from "../run-manager/run-operations.js";
import {
  closeBuiltDetectors,
  createLocalJob,
  failUnstartedJob,
  throwBusy,
} from "../run-manager/run-operations.js";
import { launchAddedStream, type StreamLaunchOptions } from "./add-stream-launch.js";
import type { UiAddStreamOperationOptions } from "./add-stream-prepare.js";
import { prepareAddStream } from "./add-stream-prepare.js";
import { type AddStreamMode, retrySelection } from "./add-stream-validate.js";
import { createPendingBuilds, type PendingBuilds } from "./stream-input.js";
import { completedResultsForAdd, completedResultsForRetry } from "./stream-retry.js";

export type { UiAddStreamOperationOptions } from "./add-stream-prepare.js";

const openAddJob = (dependencies: UiAddStreamOperationOptions, scanId: string) => {
  const job = createLocalJob(dependencies.now);
  const central = dependencies.openRun(job.controller, scanId);
  job.setOwnerToken(central.owner);
  dependencies.jobs.set(scanId, job);
  return { job, central };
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
  const { store } = dependencies.options;
  const { scan, runs, savedRequest } = prepared;
  const scanId = scan.id;
  if (mode !== "retry") {
    const completedFor = completedResultsForAdd({ store, scanId, runs });
    return { tools: request.ossTools, completedFor, silent: false };
  }
  const tools = request.detectorId === "oss" ? retrySelection(scan, runs, store) : undefined;
  // Separate additions can leave both tools in error without ever
  // creating a full OSS fingerprint. Only reuse an exact selection.
  const key = streamKeyOf(request.detectorId, tools);
  const original =
    savedRequest.streams.includes(request.detectorId) &&
    key === streamKeyOf(request.detectorId, ossToolsOf(savedRequest.ossTools));
  const added = runs.some((run) => run.streamKey === key);
  const savedDetectors = savedRequest.detectors;
  const completedFor =
    original || added
      ? completedResultsForRetry({ store, scanId, scan, savedDetectors, runs })
      : completedResultsForAdd({ store, scanId, runs });
  return { tools, completedFor, silent: true };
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
