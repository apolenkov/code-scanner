// Add-stream execution phase (sibling of add-stream.ts): after the stored
// scan has been validated and drifted files acknowledged, this builds the
// base + added detector sets, verifies the base fingerprint matches the
// saved run, opens the stream run row and hands the job to executeUiJob.
// The tail-retry launcher shares every helper and additionally resumes
// only groups without a done-key, clears the skipped flag, and keeps the
// central progress snapshot untouched.

import type { OssTool, ScanConfig } from "@codescan/core";

import type { CentralRun } from "../../central/history.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import type { StateCell } from "../../state/state-cell.js";
import type { AddStreamRequest } from "../contract/dto.js";
import { UiApiError } from "../requests/api.js";
import type { AddStreamDeps, LocalJob, PreparedAddStream } from "../run-manager/run-operations.js";
import type { AddedScanDepsInput } from "../run-manager/run-operations.js";
import { createAddedScanDeps, executeUiJob } from "../run-manager/run-operations.js";
import { scanConfig } from "../scan-input/streams.js";
import type { PendingBuilds, StreamRunSpec } from "./stream-input.js";
import { buildStreamRun, streamInputFor, verifyBaseScan } from "./stream-input.js";
import type { CompletedFor } from "./stream-retry.js";

export interface StreamLaunchOptions {
  readonly tools: readonly OssTool[] | undefined;
  readonly completedFor: CompletedFor;
  readonly silent: boolean;
}

export interface LaunchAddedStreamInput {
  readonly deps: AddStreamDeps;
  readonly prepared: PreparedAddStream;
  readonly request: AddStreamRequest;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly built: PendingBuilds;
  readonly transferred: StateCell<boolean>;
  readonly options: StreamLaunchOptions;
}

interface AddedJobInput {
  readonly input: LaunchAddedStreamInput;
  readonly spec: StreamRunSpec;
  readonly config: ScanConfig;
}

const addedJobInput = ({ input, spec, config }: AddedJobInput): AddedScanDepsInput => {
  const { deps, prepared, central, job, options } = input;
  return {
    ...(deps.options.warn === undefined ? {} : { warn: deps.options.warn }),
    config,
    cacheDir: prepared.input.config.cacheDir,
    built: spec.addedBuilt,
    central,
    job,
    scanId: prepared.scan.id,
    now: deps.now,
    completed: spec.completed,
    entries: prepared.entries,
    store: deps.options.store,
    ...(deps.retryAttempts <= 0 ? {} : { retryMaxAttempts: deps.retryAttempts }),
    ...(options.silent ? { silentProgress: true } : {}),
  };
};

interface StartAddedJobInput extends AddedJobInput {
  readonly built: PendingBuilds;
  readonly transferred: StateCell<boolean>;
}

const startAddedJob = ({
  input,
  spec,
  config,
  built,
  transferred,
}: StartAddedJobInput): Promise<void> => {
  const { deps, prepared, central, job } = input;
  const done = executeUiJob({
    id: prepared.scan.id,
    central,
    job,
    jobs: deps.jobs,
    built: spec.addedBuilt,
    store: deps.options.store,
    config,
    deps: createAddedScanDeps(addedJobInput({ input, spec, config })),
    now: deps.now,
  });
  built.set({ ...built.get(), added: undefined });
  transferred.set(true);
  return done;
};

const assertJobAlive = (job: LocalJob): void => {
  if (job.controller.signal.aborted) {
    throw new UiApiError("not-running", "scan was stopped before startup");
  }
};

interface LaunchedJob {
  readonly jobId: number;
  readonly done: Promise<void>;
}

interface OpenStreamRowInput {
  readonly input: LaunchAddedStreamInput;
  readonly spec: StreamRunSpec;
  readonly streamInput: ResolvedInput;
}

const openStreamRunRow = ({
  input,
  spec,
  streamInput,
}: OpenStreamRowInput): { readonly runId: number; readonly config: ScanConfig } => {
  const { prepared, request, central, deps, options } = input;
  const runId = central.openStreamRun({
    streamKey: spec.streamKey,
    detectorFp: spec.detectorFp,
    inputFp: spec.inputFp,
    startedAt: deps.now(),
    doneAtStart: prepared.scan.progressDone,
  });
  const removed = prepared.drift.filesRemoved.filter((path) => prepared.saved.has(path));
  if (removed.length > 0) {
    central.mergeStreamSkipped(request.detectorId, removed);
  }
  return { runId, config: scanConfig(streamInput, spec.fingerprint, options.tools) };
};

const openAndStartJob = (row: OpenStreamRowInput): LaunchedJob => {
  const { input, spec } = row;
  const { runId, config } = openStreamRunRow(row);
  // The job runs in the background; the caller observes it through the
  // returned promise (finish-skipped chains on it) or the jobs map.
  const done = startAddedJob({
    input,
    spec,
    config,
    built: input.built,
    transferred: input.transferred,
  });
  return { jobId: runId, done };
};

export const launchAddedStream = async (input: LaunchAddedStreamInput): Promise<LaunchedJob> => {
  await verifyBaseScan(input.deps, input.prepared, input.built);
  const streamInput = await streamInputFor(input.deps, input.prepared, input.request);
  assertJobAlive(input.job);
  const spec = buildStreamRun({
    deps: input.deps,
    prepared: input.prepared,
    request: input.request,
    streamInput,
    built: input.built,
    tools: input.options.tools,
    completedFor: input.options.completedFor,
  });
  return openAndStartJob({ input, spec, streamInput });
};
