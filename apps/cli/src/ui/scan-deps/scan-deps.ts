// ScanDeps wiring for UI jobs: cache, progress fan-out, manifest
// recording, resume ledger, and dashboard gate control (per-stream skip
// signals plus the post-pass retry budget).

import { performance } from "node:perf_hooks";

import type {
  DiscoveredEntry,
  ScanConfig,
  ScanDeadline,
  ScanDeps,
  ScanProgress,
  StoredDetectorResult,
} from "@codescan/core";
import { readFileItem } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import type { BuiltDetectors } from "../../detectors/wire-detectors.js";
import { createActivityTracker } from "../../stream-activity/stream-activity.js";
import { createUiCacheDeps } from "../cache-warning/cache-warning.js";
import type { ProgressDto, UiProgressEvent } from "../contract/dto.js";
import type { TrackedManifestEntry, TrackedManifestHash } from "../resume/manifest.js";
import type { LocalJob } from "../run-manager/job.js";

/** Fan-out to SSE/subscribe listeners: a throwing subscriber never
 * breaks the run or its cleanup. */
export const emit = (
  listeners: ReadonlySet<(event: UiProgressEvent) => void>,
  event: UiProgressEvent,
): void => {
  Array.from(listeners).forEach((listener) => {
    try {
      listener(event);
    } catch {
      // A disconnected subscriber cannot break a run or its cleanup.
    }
  });
};

const progressDto = (
  progress: ScanProgress,
  at: number,
  streamActivity: Readonly<Record<string, number>>,
): ProgressDto => ({
  done: progress.done,
  total: progress.total,
  perStream: progress.perStream,
  ...(Object.keys(streamActivity).length === 0 ? {} : { streamActivity }),
  phase: { name: progress.phase },
  at,
  ...(progress.files === undefined ? {} : { files: progress.files }),
});

/** Listeners recompute gates from the whole file table per event, so a
 * burst of group completions is coalesced to one event per interval. */
const PROGRESS_INTERVAL_MS = 1000;

const emitProgress = (job: LocalJob, progress: ProgressDto): void => {
  emit(job.listeners, { type: "progress", data: progress });
};

const armCooldown = (job: LocalJob): void => {
  const timer = setTimeout(() => {
    const current = job.throttle.get();
    job.throttle.set({ ...current, timer: undefined, pending: undefined });
    if (current.pending !== undefined) {
      emitProgress(job, current.pending);
      armCooldown(job);
    }
  }, PROGRESS_INTERVAL_MS);
  timer.unref();
  job.throttle.set({ ...job.throttle.get(), timer });
};

/** The first event of a window goes out at once; later ones keep only the
 * latest snapshot until the window closes. `job.progress` is always fresh. */
const publishUiRunProgress = (job: LocalJob, progress: ProgressDto): void => {
  job.setProgress(progress);
  const state = job.throttle.get();
  if (state.timer !== undefined) {
    job.throttle.set({ ...state, pending: progress });
    return;
  }
  emitProgress(job, progress);
  armCooldown(job);
};

/** Delivers the held snapshot and stops the window; call before the
 * terminal event so no progress follows `done`. */
export const flushUiRunProgress = (job: LocalJob): void => {
  const state = job.throttle.get();
  if (state.timer !== undefined) clearTimeout(state.timer);
  job.throttle.set({ ...state, timer: undefined, pending: undefined });
  if (state.pending !== undefined) emitProgress(job, state.pending);
};

export interface UiScanDepsInput {
  readonly warn?: (line: string) => void;
  readonly config: ScanConfig;
  readonly cacheDir: string;
  readonly built: BuiltDetectors;
  readonly central: CentralRun;
  readonly controller: AbortController;
  readonly job: LocalJob;
  readonly scanId: string;
  readonly now: () => number;
  readonly completed: ReadonlyMap<string, StoredDetectorResult>;
  readonly entries: readonly DiscoveredEntry[];
  readonly recordTrackedManifest?: (
    scanId: string,
    entries: readonly TrackedManifestEntry[],
  ) => void;
  readonly recordTrackedHashes?: (scanId: string, entries: readonly TrackedManifestHash[]) => void;
  readonly deadline?: ScanDeadline;
  /** Post-pass retry rounds for errored streams (0/absent disables).
   * Resolved once from CODE_SCANNER_RETRY_ATTEMPTS by the manager. */
  readonly retryMaxAttempts?: number;
  /** Retry progress is job-local only: the central progress snapshot is
   * left untouched so a stream retry never zeroes other streams'
   * counters. */
  readonly silentProgress?: boolean;
}

/** One abort controller per enabled stream, created once per job so the
 * detector signal stays stable across live skips. */
const seedStreamControllers = (job: LocalJob, config: ScanConfig): void => {
  config.streams.forEach((stream) => {
    if (!job.streamControllers.has(stream)) {
      job.streamControllers.set(stream, new AbortController());
    }
  });
};

const progressForwarder = (input: UiScanDepsInput): NonNullable<ScanDeps["onProgress"]> => {
  const tracker = createActivityTracker();
  return (progress) => {
    const at = input.now();
    const activity = tracker.track(progress.perStream, at);
    if (!input.silentProgress) input.central.onProgress(progress);
    publishUiRunProgress(input.job, progressDto(progress, at, activity));
  };
};

/** Dashboard gate control wiring: live skip state plus the post-pass
 * retry budget. Retry rounds report into the job for the gates view. */
const streamControlsFor = (
  input: UiScanDepsInput,
): Pick<ScanDeps, "streamSkip" | "streamRetry"> => ({
  streamSkip: {
    isSkipped: (id) => input.job.skippedStreams.has(id),
    signalFor: (id) => input.job.streamControllers.get(id)?.signal,
  },
  ...(input.retryMaxAttempts === undefined || input.retryMaxAttempts <= 0
    ? {}
    : {
        streamRetry: {
          maxAttempts: input.retryMaxAttempts,
          onRetryAttempt: (attempt) => {
            input.job.retryAttempts.set(attempt.stream, attempt.attempt);
          },
        },
      }),
});

/** Deadline/grace timer that never holds the process open. */
const timerFor = (): NonNullable<ScanDeps["setTimer"]> => (callback, ms) => {
  const timer = setTimeout(callback, ms);
  // unref: a deadline guard must not hold the process open.
  timer.unref();
  return () => {
    clearTimeout(timer);
  };
};

export const createUiScanDeps = (input: UiScanDepsInput): ScanDeps => {
  seedStreamControllers(input.job, input.config);
  return {
    detectors: input.built.detectors,
    discovery: { list: () => Promise.resolve(input.entries) },
    fileSource: { read: (entry, options) => readFileItem(entry, options) },
    ...createUiCacheDeps(input),
    now: input.now,
    monotonicNow: () => performance.now(),
    signal: input.controller.signal,
    onProgress: progressForwarder(input),
    onGroupCompleted: input.central.onGroupCompleted,
    onReadPhaseVerdicts: input.central.onReadPhaseVerdicts,
    onDiscoveredEntries: (entries) =>
      input.recordTrackedManifest?.(
        input.scanId,
        entries.map(({ path, mode }) => ({ path, mode })),
      ),
    onReadPhaseHashes: (entries) => input.recordTrackedHashes?.(input.scanId, entries),
    resume: { completed: input.completed },
    ...(input.deadline === undefined ? {} : { deadline: input.deadline }),
    setTimer: timerFor(),
    ...streamControlsFor(input),
  };
};

export interface AddedScanDepsInput {
  readonly warn?: (line: string) => void;
  readonly cacheDir: string;
  readonly built: BuiltDetectors;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly scanId: string;
  readonly now: () => number;
  readonly completed: ReadonlyMap<string, StoredDetectorResult>;
  readonly entries: readonly DiscoveredEntry[];
  readonly store: HistoryStore;
  readonly retryMaxAttempts?: number;
  readonly silentProgress?: boolean;
  readonly config: ScanConfig;
}

/** ScanDeps for a stream job: seeds the job-local skipped set from a
 * fresh ledger read (a tail retry clears its own flag first), persists
 * findings, and — when silent — leaves the central progress snapshot
 * untouched so the other streams' counters survive the completion pass. */
export const createAddedScanDeps = (input: AddedScanDepsInput): ScanDeps => {
  const skipped = input.store.getScan(input.scanId)?.streamState?.skipped ?? [];
  skipped.forEach((stream) => {
    // After opening an OSS job, a remaining OSS flag belongs to a different selection.
    if (stream === "oss" && input.config.streams.includes("oss")) return;
    input.job.skippedStreams.add(stream);
  });
  return createUiScanDeps({
    ...(input.warn === undefined ? {} : { warn: input.warn }),
    config: input.config,
    cacheDir: input.cacheDir,
    built: input.built,
    central: input.central,
    controller: input.job.controller,
    job: input.job,
    scanId: input.scanId,
    now: input.now,
    completed: input.completed,
    entries: input.entries,
    ...(input.retryMaxAttempts === undefined || input.retryMaxAttempts <= 0
      ? {}
      : { retryMaxAttempts: input.retryMaxAttempts }),
    // A retry persists findings but never the progress snapshot, so the
    // other streams' counters survive the completion pass.
    ...(input.silentProgress === true ? { silentProgress: true } : {}),
  });
};
