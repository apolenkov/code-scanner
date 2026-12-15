// Local job execution: the background runScan loop with its
// terminal-state cleanup. ScanDeps wiring lives in scan-deps.ts.

import type { ScanConfig, ScanDeps, ScanOutcome } from "@codescan/core";
import { runScan } from "@codescan/core";
import type { HistoryScanStatus, HistoryStore } from "@codescan/history";

import type { CentralRun } from "../../central/history.js";
import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import type { BuiltDetectors } from "../../stream-activity/wire-detectors.js";
import type { ProgressDto, UiProgressEvent } from "../cache-warning/dto.js";
import {
  createMutableMap,
  createMutableSet,
  type MutableMap,
  type MutableSet,
} from "../lifecycle/mutable-collections.js";
import { emit, flushUiRunProgress } from "../scan-deps/scan-deps.js";

const EMPTY_COVERAGE = {} as const;

export interface ProgressThrottle {
  readonly timer: ReturnType<typeof setTimeout> | undefined;
  readonly pending: ProgressDto | undefined;
}

export interface LocalJob {
  readonly controller: AbortController;
  readonly progress: ProgressDto;
  readonly setProgress: (progress: ProgressDto) => void;
  readonly listeners: MutableSet<(event: UiProgressEvent) => void>;
  /** Per-stream abort controllers, one per enabled stream — created when
   * the scan deps are built, aborted by the skip endpoint. */
  readonly streamControllers: MutableMap<string, AbortController>;
  /** Streams skipped for this job: seeded from the history ledger at
   * start, extended by live skips. Consulted on every group. */
  readonly skippedStreams: MutableSet<string>;
  /** Live retry rounds per stream (1-based), filled by the core retry. */
  readonly retryAttempts: MutableMap<string, number>;
  /** Central-history owner token once the run opened; fences the
   * skip-ledger write. */
  readonly ownerToken: string | undefined;
  readonly setOwnerToken: (token: string | undefined) => void;
  readonly throttle: StateCell<ProgressThrottle>;
}

export const createLocalJob = (now: () => number): LocalJob => {
  const progress = createStateCell<ProgressDto>({
    done: 0,
    total: 0,
    perStream: EMPTY_COVERAGE,
    phase: { name: "preflight" },
    at: now(),
  });
  const ownerToken = createStateCell<string | undefined>(undefined);
  return Object.defineProperties(
    {
      controller: new AbortController(),
      listeners: createMutableSet<(event: UiProgressEvent) => void>(),
      streamControllers: createMutableMap<string, AbortController>(),
      skippedStreams: createMutableSet<string>(),
      retryAttempts: createMutableMap<string, number>(),
      setProgress: progress.set,
      setOwnerToken: ownerToken.set,
      throttle: createStateCell<ProgressThrottle>({ timer: undefined, pending: undefined }),
    },
    {
      progress: { get: () => progress.get(), enumerable: true },
      ownerToken: { get: () => ownerToken.get(), enumerable: true },
    },
  ) as unknown as LocalJob;
};

/** Terminal event for a registered job that never reached execution
 * (preparation failure): subscribers attached after early registration
 * must observe completion instead of hanging on keep-alive. */
export const failUnstartedJob = (job: LocalJob, at: number): void => {
  emit(job.listeners, { type: "done", data: { status: "failed", at } });
};

const scanSummary = (outcome: ScanOutcome) => {
  const { piCoverage, piProvenance } = outcome;
  if (piCoverage === undefined || piProvenance === undefined) {
    throw new Error("scan outcome is missing Pi report evidence");
  }
  return {
    durationMs: Math.max(0, outcome.durationMs),
    usage: outcome.usage,
    pi: { piCoverage, piProvenance },
    timings: outcome.timings,
    counts: {
      files: outcome.files.length,
      findings: outcome.findings.length,
      flagged: outcome.files.filter((file) => file.verdict === "flagged").length,
      clean: outcome.files.filter((file) => file.verdict === "clean").length,
      skipped: outcome.files.filter((file) => file.verdict === "skipped").length,
      errors: outcome.files.filter((file) => file.verdict === "error").length,
    },
  };
};

interface UiJobExecution {
  readonly id: string;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly jobs: {
    delete: (key: string) => boolean;
  };
  readonly built: BuiltDetectors;
  readonly store: HistoryStore;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly now: () => number;
}

interface UiJobState {
  readonly status: HistoryScanStatus;
  readonly closed: boolean;
}

const closeBuilt = async (state: StateCell<UiJobState>, built: BuiltDetectors): Promise<void> => {
  if (state.get().closed) return;
  state.set({ ...state.get(), closed: true });
  await built.close();
};

const finishUiJob = async (input: UiJobExecution, state: StateCell<UiJobState>): Promise<void> => {
  try {
    await closeBuilt(state, input.built);
  } catch {
    // Keep cleanup progressing to central lease release.
  }
  try {
    input.central.close();
  } catch {
    // A close failure must not keep SSE subscribers open forever.
  }
  input.jobs.delete(input.id);
  flushUiRunProgress(input.job);
  emit(input.job.listeners, {
    type: "done",
    data: { status: state.get().status, at: input.now() },
  });
};

const finishFailedJob = (input: UiJobExecution): void => {
  if (input.store.getScan(input.id) === undefined) return;
  try {
    input.central.finish("failed", undefined);
  } catch {
    // Ownership loss forbids further writes; preserve failed locally.
  }
};

export const executeUiJob = async (input: UiJobExecution): Promise<void> => {
  const state = createStateCell<UiJobState>({ status: "failed", closed: false });
  try {
    const outcome = await runScan(input.config, input.deps);
    await closeBuilt(state, input.built);
    // Assign before persisting: if finish() throws, the terminal event must
    // still report the real scan result instead of the initial "failed".
    state.set({ ...state.get(), status: outcome.status });
    input.central.finish(outcome.status, scanSummary(outcome));
  } catch {
    finishFailedJob(input);
  } finally {
    await finishUiJob(input, state);
  }
};
