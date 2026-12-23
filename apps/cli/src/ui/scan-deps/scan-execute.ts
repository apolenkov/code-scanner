// Prepared-scan execution: fingerprint check, drift gate, ledger open and
// the background job launch. Input resolution and preflight stay in
// scan-prepare.ts.

import type { DiscoveredEntry, ScanConfig } from "@codescan/core";
import type { ScanDeadline, ScanDeps, StoredDetectorResult } from "@codescan/core";
import { gitHeadSha } from "@codescan/core";
import type { ScanRecord } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import { buildRequestFingerprint, centralScanInput } from "../../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import type { StateCell } from "../../scan-command/state-cell.js";
import type { BuiltDetectors } from "../../stream-activity/wire-detectors.js";
import { UiApiError } from "../add-stream/api.js";
import { checkDrift } from "../cache-warning/drift.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import type { MutableMap } from "../lifecycle/mutable-collections.js";
import type { ScanSelection } from "../resume/resume.js";
import {
  incompatibleResume,
  skippedStreamKeys,
  storedResultsForScan,
  withoutSkippedResults,
} from "../resume/resume.js";
import type { LocalJob, UiRunManagerOptions, UiScanDepsInput } from "../resume/run-operations.js";
import { createUiScanDeps, executeUiJob } from "../resume/run-operations.js";
import { deadlineFor, scanConfig } from "../streams/streams.js";

export interface PreparedRun {
  readonly request: StartScanRequest;
  readonly selection: ScanSelection;
  readonly existing: ScanRecord | undefined;
  readonly env: NodeJS.ProcessEnv;
  readonly input: ResolvedInput;
  readonly targetDir: string;
  readonly entries: readonly DiscoveredEntry[];
  readonly built: BuiltDetectors;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly jobs: MutableMap<string, LocalJob>;
  readonly options: UiRunManagerOptions;
  readonly now: () => number;
  readonly transferred: StateCell<boolean>;
  /** Resolved post-pass retry budget (manager-level, env or override). */
  readonly retryAttempts: number;
}

/** Versioned pass: an incompatible Pi resume moves the scan onto the
 * current fingerprint (spec dashboard-history-resume). */
const rebaseOf = (
  existing: ScanRecord,
  fingerprint: ReturnType<typeof buildRequestFingerprint>,
  request: StartScanRequest,
) =>
  incompatibleResume(existing, fingerprint)
    ? {
        rebase: {
          configHash: fingerprint.configHash,
          request: {
            ...fingerprint.request,
            ...(request.deadlineAt === undefined ? {} : { deadlineAt: request.deadlineAt }),
          },
        },
      }
    : {};

interface OpenScanOrResumeInput {
  readonly run: PreparedRun;
  readonly fingerprint: ReturnType<typeof buildRequestFingerprint>;
  readonly headSha: string | undefined;
  readonly startedAt: number;
}

const openScanOrResume = ({
  run,
  fingerprint,
  headSha,
  startedAt,
}: OpenScanOrResumeInput): void => {
  const { existing, central, input, request, targetDir } = run;
  if (existing !== undefined) {
    if (input.config.reveal !== existing.reveal) {
      throw new UiApiError("reveal-scan", "reveal scans cannot be resumed", {
        reason: "reveal-scan",
      });
    }
    central.resumeScan({
      startedAt,
      ...rebaseOf(existing, fingerprint, request),
    });
    return;
  }
  central.openScan(
    centralScanInput({
      targetDir,
      headSha,
      config: input.config,
      fingerprint,
      startedAt,
      deadlineAt: request.deadlineAt,
    }),
  );
};

const manifestRecorders = (options: UiRunManagerOptions, central: CentralRun) => ({
  recordTrackedManifest:
    options.recordTrackedManifest ??
    ((scanId, records) => {
      options.store.recordManifest(scanId, records, central.owner);
    }),
  recordTrackedHashes:
    options.recordTrackedHashes ??
    ((scanId, hashes) => {
      options.store.recordManifestHashes(scanId, hashes, central.owner);
    }),
});

/** Seeds the job-local skipped set from the resumed scan: an ordinary
 * resume never runs those streams until a finish-skipped clears them. */
const seedSkippedStreams = (run: PreparedRun): void => {
  (run.existing?.streamState?.skipped ?? []).forEach((skipped) => {
    run.job.skippedStreams.add(skipped);
  });
};

interface DepsInput {
  readonly run: PreparedRun;
  readonly config: ScanConfig;
  readonly cacheDir: string;
  readonly completed: ReadonlyMap<string, StoredDetectorResult>;
  readonly deadline: ScanDeadline | undefined;
}

const scanDepsInput = ({
  run,
  config,
  cacheDir,
  completed,
  deadline,
}: DepsInput): UiScanDepsInput => ({
  ...(run.options.warn === undefined ? {} : { warn: run.options.warn }),
  config,
  cacheDir,
  built: run.built,
  central: run.central,
  controller: run.job.controller,
  job: run.job,
  scanId: run.central.scanId,
  now: run.now,
  completed,
  entries: run.entries,
  ...(run.existing === undefined ? manifestRecorders(run.options, run.central) : {}),
  ...(deadline === undefined ? {} : { deadline }),
  ...(run.retryAttempts <= 0 ? {} : { retryMaxAttempts: run.retryAttempts }),
});

const preparedScanDeps = (input: DepsInput): ScanDeps => {
  seedSkippedStreams(input.run);
  return createUiScanDeps(scanDepsInput(input));
};

const launchPreparedJob = (run: PreparedRun, config: ScanConfig, deps: ScanDeps): void => {
  run.transferred.set(true);
  void executeUiJob({
    id: run.central.scanId,
    central: run.central,
    job: run.job,
    jobs: run.jobs,
    built: run.built,
    store: run.options.store,
    config,
    deps,
    now: run.now,
  });
};

const assertNotStopped = (run: PreparedRun): void => {
  if (run.job.controller.signal.aborted) {
    throw new UiApiError("not-running", "scan was stopped before startup");
  }
};

/** Request fingerprint of the prepared run: built detectors plus the
 * selected oss tools, over the real target dir. */
const preparedFingerprint = (run: PreparedRun): ReturnType<typeof buildRequestFingerprint> =>
  buildRequestFingerprint({ ...run.input, targetDir: run.targetDir }, run.built, {
    env: run.env,
    ...(run.selection.ossTools === undefined ? {} : { ossTools: run.selection.ossTools }),
  });

export const executePreparedScan = async (run: PreparedRun, cacheDir: string): Promise<void> => {
  const fingerprint = preparedFingerprint(run);
  const deadline = deadlineFor(run.request.deadlineAt, run.now);
  if (run.existing !== undefined) {
    await checkDrift(run.existing, {
      targetDir: run.targetDir,
      paths: run.entries.map((entry) => entry.path),
      request: run.request,
    });
  }
  const stored = storedResultsForScan(run.existing, fingerprint, run.options.store);
  const completed = withoutSkippedResults(
    stored,
    skippedStreamKeys(run.existing, run.selection.ossTools),
  );
  const headSha = await gitHeadSha(run.targetDir);
  assertNotStopped(run);
  openScanOrResume({ run, fingerprint, headSha, startedAt: run.now() });
  const config = scanConfig(
    { ...run.input, targetDir: run.targetDir },
    fingerprint,
    run.selection.ossTools,
  );
  const deps = preparedScanDeps({ run, config, cacheDir, completed, deadline });
  launchPreparedJob(run, config, deps);
};
