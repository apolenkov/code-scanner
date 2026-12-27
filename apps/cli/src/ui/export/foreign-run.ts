// Progress observation for runs owned by another `code-scanner ui` process:
// the store lock/run state is the shared truth — polled so a second ui still
// sees progress. Local jobs (run-manager.ts) get precise progress instead.

import type { HistoryFileRow, HistoryStore, ScanRecord } from "@codescan/history";

import { createStateCell } from "../../state/state-cell.js";
import type { ProgressDto, UiProgressEvent } from "../contract/dto.js";
import { gatesForScan } from "../gates/gates.js";
import { checkedByAllFromFiles, coverageFromFiles } from "../read/read-coverage.js";
import { coveredFiles } from "../read/read-tools.js";

// The ledger may have advanced since the last persisted progress tick.
export const reconcileProgress = (
  data: ProgressDto,
  files: readonly HistoryFileRow[],
): ProgressDto => {
  const saved = coverageFromFiles(files);
  const perStream = Object.fromEntries(
    Object.entries(data.perStream).map(([name, counts]) => {
      const recovered = Math.min(
        counts.skipped,
        Math.max(0, (saved[name]?.checked ?? 0) - counts.checked),
      );
      return [
        name,
        { ...counts, checked: counts.checked + recovered, skipped: counts.skipped - recovered },
      ];
    }),
  );
  return { ...data, perStream };
};

const EMPTY_COVERAGE = {} as const;

/** A throwing subscriber must not escape the poll callback: inside
 * setInterval that exception would terminate the process. */
const notify = (listener: (event: UiProgressEvent) => void, event: UiProgressEvent): void => {
  try {
    listener(event);
  } catch {
    // The subscriber owns its own error reporting.
  }
};

const liveRun = (store: HistoryStore, scanId: string): boolean =>
  store.scanRuns(scanId).some((run) => run.status === "running" && run.finishedAt === undefined);

/** Builds the foreign-run DTO from one scan row through the shared
 * progress_json parsing (ScanRecord.progress) — the single place that
 * interprets the snapshot, so SSE polling reuses it instead of a second
 * parser. Missing snapshot reads as before: empty perStream, no activity. */
export const scanProgressDto = (
  scan: Pick<ScanRecord, "progressDone" | "progressTotal" | "progress">,
  at: number,
): ProgressDto => {
  const perStream = scan.progress?.perStream ?? EMPTY_COVERAGE;
  const activity = scan.progress?.streamActivity;
  const files = scan.progress?.files;
  return {
    done: scan.progressDone,
    total: scan.progressTotal,
    perStream,
    ...(activity === undefined || Object.keys(activity).length === 0
      ? {}
      : { streamActivity: activity }),
    phase: { name: "scan" },
    at,
    ...(files === undefined ? {} : { files }),
  };
};

/** Change-detection key for the poll: `at` is the event timestamp and moves
 * on every tick, so it must stay out of the comparison — a volatile field
 * makes the guard always true and emits on every poll. Counter and activity
 * movement without done growth must still emit. */
export const progressChangeKey = (progress: ProgressDto): string =>
  JSON.stringify({
    done: progress.done,
    total: progress.total,
    perStream: progress.perStream,
    streamActivity: progress.streamActivity ?? {},
    phase: progress.phase,
    files: progress.files ?? null,
    checkedByAll: progress.checkedByAll ?? null,
    gates: progress.gates ?? {},
  });

/** Snapshot fallback for a foreign running scan: no local owner, but the
 * row carries a progress snapshot. Interrupted rows stay empty so the
 * dashboard's `isLive`/pending/done meanings do not change (a running row
 * without a live lease is crash residue, not a live job). */
export const snapshotActiveJob = (
  scan: Pick<ScanRecord, "status" | "progress" | "progressDone" | "progressTotal">,
  interrupted: boolean,
  at: number,
): ProgressDto | undefined =>
  scan.status === "running" && scan.progress !== undefined && !interrupted
    ? scanProgressDto(scan, at)
    : undefined;

export interface HistoryProgressOptions {
  readonly now: () => number;
  readonly staleMs: number;
}

export const historyProgress = (
  store: HistoryStore,
  scanId: string,
  { now, staleMs }: HistoryProgressOptions,
): ProgressDto | undefined => {
  const scan = store.getScan(scanId);
  const lock = store.lockState(scanId, staleMs);
  if (scan === undefined || lock?.live !== true || !liveRun(store, scanId)) {
    return undefined;
  }
  const progress = scanProgressDto(scan, now());
  const runs = store.scanRuns(scanId);
  const files = coveredFiles(store, scan, runs);
  return {
    ...reconcileProgress(progress, files),
    checkedByAll: checkedByAllFromFiles(files, { streams: scan.streams, runs }, progress.perStream),
    gates: gatesForScan({ store, manager: undefined, record: scan, preloaded: { files, runs } }),
  };
};

export interface SubscribeForeignRunInput {
  readonly store: HistoryStore;
  readonly scanId: string;
  readonly now: () => number;
  readonly staleMs: number;
  readonly pollIntervalMs: number;
  readonly listener: (event: UiProgressEvent) => void;
}

interface PollState {
  readonly active: boolean;
  readonly lastSnapshot: string;
}

const pollForeignRun = (
  input: SubscribeForeignRunInput,
  state: ReturnType<typeof createStateCell<PollState>>,
  timer: ReturnType<typeof setInterval>,
): void => {
  const { store, scanId, now, staleMs, listener } = input;
  const current = historyProgress(store, scanId, { now, staleMs });
  if (current !== undefined) {
    const snapshot = progressChangeKey(current);
    if (snapshot !== state.get().lastSnapshot) {
      state.set({ ...state.get(), lastSnapshot: snapshot });
      notify(listener, { type: "progress", data: current });
    }
    return;
  }
  const scan = store.getScan(scanId);
  // The row may be gone (deleted or expired): a subscriber waiting for the
  // stream to end still needs a terminal event, or the SSE keep-alive
  // would hold the connection open forever.
  notify(listener, {
    type: "done",
    data: { status: scan?.status ?? "completed", at: now() },
  });
  state.set({ ...state.get(), active: false });
  clearInterval(timer);
};

export const subscribeToForeignRun = (input: SubscribeForeignRunInput): (() => void) => {
  const { store, scanId, now, staleMs, pollIntervalMs } = input;
  const initial = historyProgress(store, scanId, { now, staleMs });
  if (initial === undefined) return () => undefined;
  const state = createStateCell<PollState>({
    active: true,
    lastSnapshot: progressChangeKey(initial),
  });
  const timer = setInterval(() => {
    pollForeignRun(input, state, timer);
  }, pollIntervalMs);
  timer.unref();
  return () => {
    if (state.get().active) {
      state.set({ ...state.get(), active: false });
      clearInterval(timer);
    }
  };
};
