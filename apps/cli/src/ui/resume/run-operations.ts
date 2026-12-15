import { dirname } from "node:path";

import type { DetectorId, DiscoveredEntry, worktreeStatus } from "@codescan/core";
import { listTrackedFiles } from "@codescan/core";
import type { HistoryStore, ScanRecord, ScanRunRecord } from "@codescan/history";
import { DEFAULT_LOCK_STALE_MS, defaultHistoryPath } from "@codescan/history";

import type { PreflightDeps } from "../../preflight/preflight.js";
import { parseRetryAttempts } from "../../retry-attempts/retry-attempts.js";
import type { ResolvedInput } from "../../scan-command/scan-input.js";
import type { BuiltDetectors, DetectorsInput } from "../../stream-activity/wire-detectors.js";
import { buildDetectors } from "../../stream-activity/wire-detectors.js";
import { UiApiError } from "../add-stream/api.js";
import type {
  AddStreamRequest,
  ProgressDto,
  StartScanRequest,
  UiExportResult,
  UiProgressEvent,
  UiScanQueue,
} from "../cache-warning/dto.js";
import { exportManagerReport } from "../export/export.js";
import type { LocalJob } from "../fs/job.js";
import type { TrackedManifestEntry, TrackedManifestHash } from "../lifecycle/manifest.js";
import { manifestEntriesForTarget } from "../lifecycle/manifest.js";
import type { MutableMap } from "../lifecycle/mutable-collections.js";
import { createUiPreflightDeps } from "../lifecycle/preflight.js";
import type { UiInputDeps } from "../streams/streams.js";

export type { LocalJob } from "../fs/job.js";
export { createLocalJob, executeUiJob, failUnstartedJob } from "../fs/job.js";
export type { TrackedManifestEntry, TrackedManifestHash } from "../lifecycle/manifest.js";
export { manifestEntriesForTarget } from "../lifecycle/manifest.js";
export type { UiScanDepsInput } from "../scan-deps/scan-deps.js";
export type { AddedScanDepsInput } from "../scan-deps/scan-deps.js";
export { createAddedScanDeps, createUiScanDeps } from "../scan-deps/scan-deps.js";

export interface UiRunManagerOptions {
  readonly store: HistoryStore;
  readonly historyPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly now?: () => number;
  readonly staleMs?: number;
  readonly pollIntervalMs?: number;
  readonly preflightDeps?: Partial<Omit<PreflightDeps, "env">>;
  /** Warning sink for scan-time notices (egress boundary) — defaults to
   * the dashboard server's stderr. */
  readonly warn?: (line: string) => void;
  /** Explicit post-pass retry budget (rounds after the main pass).
   * Defaults to CODE_SCANNER_RETRY_ATTEMPTS (default 2, 0 disables). */
  readonly retryAttempts?: number;
  readonly buildDetectors?: (input: DetectorsInput) => BuiltDetectors;
  /** Shared by new, resumed and added-stream jobs. */
  readonly inputDeps?: Omit<UiInputDeps, "dataDir">;
  readonly readTrackedManifest?: (scanId: string) => readonly TrackedManifestEntry[] | undefined;
  readonly recordTrackedManifest?: (
    scanId: string,
    entries: readonly TrackedManifestEntry[],
  ) => void;
  readonly recordTrackedHashes?: (scanId: string, entries: readonly TrackedManifestHash[]) => void;
}

export const trackedEntriesForScan = async (
  options: UiRunManagerOptions,
  targetDir: string,
  existing: ScanRecord | undefined,
): Promise<readonly DiscoveredEntry[]> => {
  if (existing === undefined) return listTrackedFiles(targetDir);
  const manifest =
    options.readTrackedManifest === undefined
      ? options.store.manifest(existing.id)
      : options.readTrackedManifest(existing.id);
  if (manifest === undefined) {
    throw new UiApiError(
      "resume-mismatch",
      "the original tracked-file set is unavailable; this scan cannot be resumed safely",
      { reason: "original-file-set-unavailable" },
    );
  }
  return manifestEntriesForTarget(targetDir, manifest);
};

export const uiRunError = (code: string, message: string, reason?: string): UiApiError =>
  new UiApiError(code, message, reason === undefined ? undefined : { reason });

/** Standard busy-slot refusal shared by stream-job entry points. */
export const throwBusy = (): never => {
  throw uiRunError("scan-already-running", "another scan is already running");
};

export interface AddStreamDeps {
  readonly options: UiRunManagerOptions;
  readonly env: NodeJS.ProcessEnv;
  readonly now: () => number;
  readonly preflight: PreflightDeps;
  readonly build: (
    input: Parameters<NonNullable<UiRunManagerOptions["buildDetectors"]>>[0],
  ) => BuiltDetectors;
  readonly jobs: MutableMap<string, LocalJob>;
  /** Resolved post-pass retry budget (manager-level, env or override). */
  readonly retryAttempts: number;
  /** Central data dir (dirname of the history db) — the default cache
   * root; keeps isolated test stores from sharing a global cache. */
  readonly dataDir: string;
}

interface ManagerScalars {
  readonly historyPath: string | undefined;
  readonly dataDir: string;
  readonly now: () => number;
  readonly staleMs: number;
  readonly pollIntervalMs: number;
  readonly preflight: PreflightDeps;
  readonly build: (
    input: Parameters<NonNullable<UiRunManagerOptions["buildDetectors"]>>[0],
  ) => BuiltDetectors;
  readonly retryAttempts: number;
}

/** Default warning sink: the dashboard server's stderr (main.ts injects io.err). */
const stderrWrite = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

const DEFAULT_PROGRESS_POLL_MS = 2000;

/** Environment-derived manager scalars: paths, clocks, preflight,
 * builders and the retry budget (warns once on garbage). */
export const managerScalars = (
  options: UiRunManagerOptions,
  env: NodeJS.ProcessEnv,
): ManagerScalars => {
  const warn = options.warn ?? stderrWrite;
  const historyPath = options.historyPath ?? env.CODESCAN_HISTORY_PATH;
  return {
    historyPath,
    dataDir: dirname(historyPath ?? defaultHistoryPath()),
    now: options.now ?? Date.now,
    staleMs: options.staleMs ?? DEFAULT_LOCK_STALE_MS,
    pollIntervalMs: options.pollIntervalMs ?? DEFAULT_PROGRESS_POLL_MS,
    preflight: createUiPreflightDeps(env, options.preflightDeps),
    build: options.buildDetectors ?? buildDetectors,
    retryAttempts:
      options.retryAttempts ?? parseRetryAttempts(env.CODE_SCANNER_RETRY_ATTEMPTS, warn),
  };
};

/** Write/progress side of the UI. Implemented by run-manager.ts. */
export interface RunManager {
  readonly queue?: UiScanQueue;
  readonly start: (req: StartScanRequest) => Promise<{ readonly id: string }>;
  readonly stop: (scanId: string) => Promise<void>;
  readonly addStream: (
    scanId: string,
    req: AddStreamRequest,
  ) => Promise<{ readonly jobId: number }>;
  /** Gate control: skips one stream of a running scan — the rest
   * run to completion, unfinished groups keep no done-key. */
  readonly skipStream: (
    scanId: string,
    stream: DetectorId,
  ) => Promise<{ readonly skipped: DetectorId }>;
  /** Gate control: re-runs one stream's tails (groups without a
   * done-key) on a completed/failed scan; clears its skipped flag.
   * The path stream wins over the body's `detectorId`. */
  readonly retryStream: (
    scanId: string,
    req: AddStreamRequest,
  ) => Promise<{ readonly jobId: number }>;
  /** Gate control: re-runs every skipped stream, one job at
   * a time; returns the first job id. */
  readonly finishSkipped: (scanId: string) => Promise<{ readonly jobId: number }>;
  /** Configured post-pass retry budget (CODE_SCANNER_RETRY_ATTEMPTS).
   * Absent on managers that predate the field. */
  readonly retryMaxAttempts?: number;
  /** Live retry rounds per stream (1-based); absent without a live job. */
  readonly retryAttempts?: (scanId: string) => ReadonlyMap<string, number> | undefined;
  readonly exportReport: (scanId: string, outDir?: string) => Promise<UiExportResult>;
  /** Live snapshot of the active job on a scan (stream-run counts —
   * a terminal scan with a live job still reports progress). */
  readonly progress: (scanId: string) => ProgressDto | undefined;
  /** Live events of the active job; returns the unsubscribe function. */
  readonly subscribe: (scanId: string, listener: (event: UiProgressEvent) => void) => () => void;
}

export interface PreparedAddStream {
  readonly scan: ScanRecord;
  readonly savedRequest: NonNullable<ScanRecord["request"]>;
  readonly runs: readonly ScanRunRecord[];
  readonly input: ResolvedInput;
  readonly targetDir: string;
  readonly entries: readonly DiscoveredEntry[];
  readonly saved: ReadonlySet<string>;
  readonly drift: Awaited<ReturnType<typeof worktreeStatus>>;
}

export const closeBuiltDetectors = async (detector: BuiltDetectors | undefined): Promise<void> => {
  if (detector === undefined) return;
  try {
    await detector.close();
  } catch {
    // Cleanup failure must not replace the setup failure.
  }
};

export const createUiStopOperation =
  (deps: {
    readonly store: HistoryStore;
    readonly jobs: ReadonlyMap<string, LocalJob>;
    readonly staleMs: number;
  }): RunManager["stop"] =>
  (scanId) =>
    Promise.resolve().then(() => {
      if (!deps.store.requestStop(scanId, deps.staleMs))
        throw new UiApiError("not-running", "scan is not running");
      deps.jobs.get(scanId)?.controller.abort();
    });

export const createUiExportOperation =
  (store: HistoryStore, historyPath: string | undefined): RunManager["exportReport"] =>
  (scanId, outDir) =>
    exportManagerReport({
      store,
      historyPath,
      scanId,
      ...(outDir === undefined ? {} : { outDir }),
    });
