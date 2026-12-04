// Add-stream execution phase (sibling of ui-add-stream.ts): after the stored
// scan has been validated and drifted files acknowledged, this builds the
// base + added detector sets, verifies the base fingerprint matches the
// saved run, opens the stream run row and hands the job to executeUiJob.
// The tail-retry launcher shares every helper and additionally resumes
// only groups without a done-key, clears the skipped flag, and keeps the
// central progress snapshot untouched.

import type { OssTool, ScanConfig } from "@codescan/core";

import type { CentralRun } from "./central-history.js";
import type { ResolvedInput } from "./scan-input.js";
import { UiApiError } from "./ui-api.js";
import type { AddStreamRequest } from "./ui-dto.js";
import type {
  AddStreamDeps,
  LocalJob,
  PendingBuilds,
  PreparedAddStream,
} from "./ui-run-operations.js";
import type { AddedScanDepsInput } from "./ui-run-operations.js";
import { createAddedScanDeps, executeUiJob } from "./ui-run-operations.js";
import type { StreamRunSpec } from "./ui-stream-input.js";
import { streamInputFor, verifyBaseScan } from "./ui-stream-input.js";
import { buildStreamRun } from "./ui-stream-input.js";
import type { CompletedFor } from "./ui-stream-retry.js";
import { scanConfig } from "./ui-streams.js";

const addedJobInput = (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  spec: StreamRunSpec,
  config: ScanConfig,
  central: CentralRun,
  job: LocalJob,
  silent: boolean,
): AddedScanDepsInput => ({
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
  ...(spec.piGateStatus === undefined
    ? {}
    : { piGateStatus: spec.piGateStatus }),
  ...(deps.retryAttempts <= 0 ? {} : { retryMaxAttempts: deps.retryAttempts }),
  ...(silent ? { silentProgress: true } : {}),
});

const startAddedJob = (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  spec: StreamRunSpec,
  config: ScanConfig,
  central: CentralRun,
  job: LocalJob,
  built: PendingBuilds,
  state: { transferred: boolean },
  silent: boolean,
): Promise<void> => {
  const { jobs, options, now } = deps;
  const done = executeUiJob({
    id: prepared.scan.id,
    central,
    job,
    jobs,
    built: spec.addedBuilt,
    store: options.store,
    config,
    deps: createAddedScanDeps(
      addedJobInput(deps, prepared, spec, config, central, job, silent),
    ),
    now,
  });
  built.added = undefined;
  state.transferred = true;
  return done;
};

const assertJobAlive = (job: LocalJob): void => {
  if (job.controller.signal.aborted) {
    throw new UiApiError("not-running", "scan was stopped before startup");
  }
};

/** Stream-job launch options: the request tools only fit a brand-new
 * stream; a tail retry re-runs the saved subset, resumes tails, and
 * stays silent on the central progress snapshot. */
export interface StreamLaunchOptions {
  readonly tools: readonly OssTool[] | undefined;
  readonly completedFor: CompletedFor;
  readonly silent: boolean;
}

interface LaunchedJob {
  readonly jobId: number;
  readonly done: Promise<void>;
}

const openStreamRunRow = (
  prepared: PreparedAddStream,
  spec: StreamRunSpec,
  request: AddStreamRequest,
  streamInput: ResolvedInput,
  tools: readonly OssTool[] | undefined,
  central: CentralRun,
  now: () => number,
): { readonly runId: number; readonly config: ScanConfig } => {
  const runId = central.openStreamRun({
    streamKey: spec.streamKey,
    detectorFp: spec.detectorFp,
    inputFp: spec.inputFp,
    startedAt: now(),
    doneAtStart: prepared.scan.progressDone,
  });
  const removed = prepared.drift.filesRemoved.filter((path) =>
    prepared.saved.has(path),
  );
  if (removed.length > 0) {
    central.mergeStreamSkipped(request.detectorId, removed);
  }
  return { runId, config: scanConfig(streamInput, spec.fingerprint, tools) };
};

const openAndStartJob = (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
  streamInput: ResolvedInput,
  tools: readonly OssTool[] | undefined,
  spec: StreamRunSpec,
  central: CentralRun,
  job: LocalJob,
  built: PendingBuilds,
  state: { transferred: boolean },
  silent: boolean,
): LaunchedJob => {
  const { runId, config } = openStreamRunRow(
    prepared,
    spec,
    request,
    streamInput,
    tools,
    central,
    deps.now,
  );
  // The job runs in the background; the caller observes it through the
  // returned promise (finish-skipped chains on it) or the jobs map.
  const done = startAddedJob(
    deps,
    prepared,
    spec,
    config,
    central,
    job,
    built,
    state,
    silent,
  );
  return { jobId: runId, done };
};

export const launchAddedStream = async (
  deps: AddStreamDeps,
  prepared: PreparedAddStream,
  request: AddStreamRequest,
  central: CentralRun,
  job: LocalJob,
  built: PendingBuilds,
  state: { transferred: boolean },
  options: StreamLaunchOptions,
): Promise<LaunchedJob> => {
  await verifyBaseScan(deps, prepared, built);
  const streamInput = await streamInputFor(deps, prepared, request);
  assertJobAlive(job);
  const spec = buildStreamRun(
    deps,
    prepared,
    request,
    streamInput,
    built,
    options.tools,
    options.completedFor,
  );
  return openAndStartJob(
    deps,
    prepared,
    request,
    streamInput,
    options.tools,
    spec,
    central,
    job,
    built,
    state,
    options.silent,
  );
};
