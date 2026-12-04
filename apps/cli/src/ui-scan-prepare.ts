import { realpath } from "node:fs/promises";

import type { DiscoveredEntry } from "@codescan/core";
import type { ScanRecord } from "@codescan/history";

import type { CentralRun } from "./central-history.js";
import type { PreflightDeps } from "./preflight.js";
import { warnGateNotices, warnUiEgress } from "./run-report.js";
import type { ResolvedInput } from "./scan-input.js";
import { UiApiError } from "./ui-api.js";
import type { StartScanRequest } from "./ui-dto.js";
import type { ScanSelection } from "./ui-resume.js";
import { selectScanInputs } from "./ui-resume.js";
import type { LocalJob, UiRunManagerOptions } from "./ui-run-operations.js";
import { trackedEntriesForScan } from "./ui-run-operations.js";
import type { PreparedRun } from "./ui-scan-execute.js";
import { executePreparedScan } from "./ui-scan-execute.js";
import { checkUiPreflight, resolveUiInput } from "./ui-streams.js";
import type { BuiltDetectors, DetectorsInput } from "./wire-detectors.js";
import { detectorInput } from "./wire-detectors.js";

const assertTarget = (
  existing: ScanRecord | undefined,
  targetDir: string,
): void => {
  if (existing !== undefined && targetDir !== existing.targetDir) {
    throw new UiApiError("resume-mismatch", "scan target changed", {
      reason: "target-dir",
    });
  }
};

const assertStartable = (central: CentralRun, job: LocalJob): void => {
  central.assertOwned();
  if (job.controller.signal.aborted) {
    throw new UiApiError("not-running", "scan was stopped before startup");
  }
};

interface PreparedInput {
  readonly selection: ScanSelection;
  readonly input: ResolvedInput;
  readonly targetDir: string;
  readonly entries: readonly DiscoveredEntry[];
}

const manifestEntries = async (
  options: UiPrepareOperationOptions["options"],
  targetDir: string,
  existing: PreparedInput["selection"]["existing"],
): Promise<readonly DiscoveredEntry[]> =>
  (await trackedEntriesForScan(options, targetDir, existing)).map(
    ({ path, absPath, mode }) => ({ path, absPath, mode }),
  );

const resolvePreparedInput = async (
  dependencies: UiPrepareOperationOptions,
  request: StartScanRequest,
  central: CentralRun,
  job: LocalJob,
): Promise<PreparedInput> => {
  const { options, env, preflight } = dependencies;
  const selection = selectScanInputs(request, options.store);
  const input = await resolveUiInput(
    request.targetDir,
    selection.streams,
    { ...request },
    env,
    dependencies.dataDir,
    options.inputDeps,
  );
  const targetDir = await realpath(input.targetDir);
  assertTarget(selection.existing, targetDir);
  await checkUiPreflight(input, preflight, {
    targetDir,
    streams: input.config.streams,
    ...(selection.ossTools === undefined
      ? {}
      : { ossTools: selection.ossTools }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  });
  warnUiEgress(input.config, options.warn);
  warnGateNotices(input.gateNotices, options.warn);
  assertStartable(central, job);
  const entries = await manifestEntries(options, targetDir, selection.existing);
  return { selection, input, targetDir, entries };
};

const buildPreparedDetectors = (
  dependencies: UiPrepareOperationOptions,
  prepared: PreparedInput,
): BuiltDetectors => {
  const { env, build } = dependencies;
  const { selection, input, targetDir, entries } = prepared;
  return build(
    detectorInput(
      { ...input, targetDir },
      input.config.streams,
      new Set(entries.map((entry) => entry.path)),
      env,
      selection.ossTools,
    ),
  );
};

const toPreparedRun = (
  dependencies: UiPrepareOperationOptions,
  prepared: PreparedInput,
  request: StartScanRequest,
  central: CentralRun,
  job: LocalJob,
  built: BuiltDetectors,
  transferred: { value: boolean },
): PreparedRun => ({
  request,
  selection: prepared.selection,
  existing: prepared.selection.existing,
  env: dependencies.env,
  input: prepared.input,
  targetDir: prepared.targetDir,
  entries: prepared.entries,
  built,
  central,
  job,
  jobs: dependencies.jobs,
  options: dependencies.options,
  now: dependencies.now,
  transferred,
  retryAttempts: dependencies.retryAttempts,
});

const runPreparedScan = async (
  dependencies: UiPrepareOperationOptions,
  prepared: PreparedInput,
  request: StartScanRequest,
  central: CentralRun,
  job: LocalJob,
): Promise<void> => {
  const built = buildPreparedDetectors(dependencies, prepared);
  const transferred = { value: false };
  const run = toPreparedRun(
    dependencies,
    prepared,
    request,
    central,
    job,
    built,
    transferred,
  );
  try {
    await executePreparedScan(run, prepared.input.config.cacheDir);
  } catch (error) {
    if (!transferred.value) {
      try {
        await built.close();
      } catch {
        // Preserve the sanitized setup failure.
      }
    }
    throw error;
  }
};

interface UiPrepareOperationOptions {
  readonly options: UiRunManagerOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => number;
  readonly preflight: PreflightDeps;
  readonly build: (input: DetectorsInput) => BuiltDetectors;
  readonly jobs: Map<string, LocalJob>;
  /** Central data dir (dirname of the history db) — the default cache
   * root; keeps isolated test stores from sharing a global cache. */
  readonly dataDir: string;
  /** Resolved post-pass retry budget (manager-level, env or override). */
  readonly retryAttempts: number;
}

export const createUiPrepareOperation = (
  dependencies: UiPrepareOperationOptions,
): ((
  request: StartScanRequest,
  central: CentralRun,
  job: LocalJob,
) => Promise<void>) => {
  return async (request, central, job) => {
    const prepared = await resolvePreparedInput(
      dependencies,
      request,
      central,
      job,
    );
    await runPreparedScan(dependencies, prepared, request, central, job);
  };
};
