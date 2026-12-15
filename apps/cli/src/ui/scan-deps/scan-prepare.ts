import { realpath } from "node:fs/promises";

import type { DiscoveredEntry } from "@codescan/core";
import type { ScanRecord } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import type { PreflightDeps } from "../../preflight/preflight.js";
import { warnInputNotices, warnUiEgress } from "../../retry-attempts/run-report.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import type { BuiltDetectors, DetectorsInput } from "../../stream-activity/wire-detectors.js";
import { detectorInput } from "../../stream-activity/wire-detectors.js";
import { UiApiError } from "../add-stream/api.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import type { MutableMap } from "../lifecycle/mutable-collections.js";
import type { ScanSelection } from "../resume/resume.js";
import { selectScanInputs } from "../resume/resume.js";
import type { LocalJob, UiRunManagerOptions } from "../resume/run-operations.js";
import { trackedEntriesForScan } from "../resume/run-operations.js";
import { checkUiPreflight, resolveUiInput } from "../streams/streams.js";
import type { PreparedRun } from "./scan-execute.js";
import { executePreparedScan } from "./scan-execute.js";

const assertTarget = (existing: ScanRecord | undefined, targetDir: string): void => {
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
  (await trackedEntriesForScan(options, targetDir, existing)).map(({ path, absPath, mode }) => ({
    path,
    absPath,
    mode,
  }));

interface ResolvePreparedInput {
  readonly dependencies: UiPrepareOperationOptions;
  readonly request: StartScanRequest;
  readonly central: CentralRun;
  readonly job: LocalJob;
}

const resolvePreparedInput = async ({
  dependencies,
  request,
  central,
  job,
}: ResolvePreparedInput): Promise<PreparedInput> => {
  const { options, env, preflight } = dependencies;
  const selection = selectScanInputs(request, options.store);
  const input = await resolveUiInput({
    target: request.targetDir,
    streams: selection.streams,
    request: { ...request },
    env,
    dataDir: dependencies.dataDir,
    ...(options.inputDeps === undefined ? {} : { deps: options.inputDeps }),
  });
  const targetDir = await realpath(input.targetDir);
  assertTarget(selection.existing, targetDir);
  await checkUiPreflight(input, preflight, {
    targetDir,
    streams: input.config.streams,
    ...(selection.ossTools === undefined ? {} : { ossTools: selection.ossTools }),
    ...(options.warn === undefined ? {} : { warn: options.warn }),
  });
  warnUiEgress(input.config, options.warn);
  warnInputNotices(input.inputNotices, options.warn);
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
      {
        streams: input.config.streams,
        trackedPaths: new Set(entries.map((entry) => entry.path)),
        env,
        ...(selection.ossTools === undefined ? {} : { ossTools: selection.ossTools }),
      },
    ),
  );
};

interface ToPreparedRunInput {
  readonly dependencies: UiPrepareOperationOptions;
  readonly prepared: PreparedInput;
  readonly request: StartScanRequest;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly built: BuiltDetectors;
  readonly transferred: StateCell<boolean>;
}

const toPreparedRun = ({
  dependencies,
  prepared,
  request,
  central,
  job,
  built,
  transferred,
}: ToPreparedRunInput): PreparedRun => ({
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

interface RunPreparedScanInput {
  readonly dependencies: UiPrepareOperationOptions;
  readonly prepared: PreparedInput;
  readonly request: StartScanRequest;
  readonly central: CentralRun;
  readonly job: LocalJob;
}

const closeUnusedBuilt = async (
  built: BuiltDetectors,
  transferred: StateCell<boolean>,
): Promise<void> => {
  if (transferred.get()) return;
  try {
    await built.close();
  } catch {
    // Preserve the sanitized setup failure.
  }
};

const runPreparedScan = async ({
  dependencies,
  prepared,
  request,
  central,
  job,
}: RunPreparedScanInput): Promise<void> => {
  const built = buildPreparedDetectors(dependencies, prepared);
  const transferred = createStateCell(false);
  const run = toPreparedRun({
    dependencies,
    prepared,
    request,
    central,
    job,
    built,
    transferred,
  });
  try {
    await executePreparedScan(run, prepared.input.config.cacheDir);
  } catch (error) {
    await closeUnusedBuilt(built, transferred);
    throw error;
  }
};

interface UiPrepareOperationOptions {
  readonly options: UiRunManagerOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => number;
  readonly preflight: PreflightDeps;
  readonly build: (input: DetectorsInput) => BuiltDetectors;
  readonly jobs: MutableMap<string, LocalJob>;
  /** Central data dir (dirname of the history db) — the default cache
   * root; keeps isolated test stores from sharing a global cache. */
  readonly dataDir: string;
  /** Resolved post-pass retry budget (manager-level, env or override). */
  readonly retryAttempts: number;
}

export const createUiPrepareOperation = (
  dependencies: UiPrepareOperationOptions,
): ((request: StartScanRequest, central: CentralRun, job: LocalJob) => Promise<void>) => {
  return async (request, central, job) => {
    const prepared = await resolvePreparedInput({ dependencies, request, central, job });
    await runPreparedScan({ dependencies, prepared, request, central, job });
  };
};
