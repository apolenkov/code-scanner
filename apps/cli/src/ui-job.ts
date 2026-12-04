// Local job execution: the background runScan loop with its
// terminal-state cleanup. ScanDeps wiring lives in ui-scan-deps.ts.

import type { ScanConfig, ScanDeps, ScanOutcome } from "@codescan/core";
import { runScan } from "@codescan/core";
import type { HistoryScanStatus, HistoryStore } from "@codescan/history";

import type { CentralRun } from "./central-history.js";
import type { ProgressDto, UiProgressEvent } from "./ui-dto.js";
import { emit, flushUiRunProgress } from "./ui-scan-deps.js";
import type { BuiltDetectors } from "./wire-detectors.js";

const EMPTY_COVERAGE = {} as const;

export interface LocalJob {
  readonly controller: AbortController;
  progress: ProgressDto;
  readonly listeners: Set<(event: UiProgressEvent) => void>;
  /** Per-stream abort controllers, one per enabled stream — created when
   * the scan deps are built, aborted by the skip endpoint. */
  readonly streamControllers: Map<string, AbortController>;
  /** Streams skipped for this job: seeded from the history ledger at
   * start, extended by live skips. Consulted on every group. */
  readonly skippedStreams: Set<string>;
  /** Live retry rounds per stream (1-based), filled by the core retry. */
  readonly retryAttempts: Map<string, number>;
  /** Central-history owner token once the run opened; fences the
   * skip-ledger write. */
  ownerToken: string | undefined;
}

export const createLocalJob = (now: () => number): LocalJob => ({
  controller: new AbortController(),
  progress: {
    done: 0,
    total: 0,
    perStream: EMPTY_COVERAGE,
    phase: { name: "preflight" },
    at: now(),
  },
  listeners: new Set(),
  streamControllers: new Map(),
  skippedStreams: new Set(),
  retryAttempts: new Map(),
  ownerToken: undefined,
});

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
    ...(outcome.piGateStatus === undefined
      ? {}
      : {
          piGate: {
            status: outcome.piGateStatus,
            ...(outcome.piGateUsage === undefined
              ? {}
              : { usage: outcome.piGateUsage }),
          },
        }),
    timings: outcome.timings,
    counts: {
      files: outcome.files.length,
      findings: outcome.findings.length,
      flagged: outcome.files.filter((file) => file.verdict === "flagged")
        .length,
      clean: outcome.files.filter((file) => file.verdict === "clean").length,
      skipped: outcome.files.filter((file) => file.verdict === "skipped")
        .length,
      errors: outcome.files.filter((file) => file.verdict === "error").length,
    },
  };
};

interface UiJobExecution {
  readonly id: string;
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly jobs: Map<string, LocalJob>;
  readonly built: BuiltDetectors;
  readonly store: HistoryStore;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly now: () => number;
}

interface UiJobState {
  status: HistoryScanStatus;
  closed: boolean;
}

const closeBuilt = async (
  state: UiJobState,
  built: BuiltDetectors,
): Promise<void> => {
  if (state.closed) return;
  state.closed = true;
  await built.close();
};

const finishUiJob = async (
  input: UiJobExecution,
  state: UiJobState,
): Promise<void> => {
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
    data: { status: state.status, at: input.now() },
  });
};

export const executeUiJob = async (input: UiJobExecution): Promise<void> => {
  const state: UiJobState = { status: "failed", closed: false };
  try {
    const outcome = await runScan(input.config, input.deps);
    await closeBuilt(state, input.built);
    // Assign before persisting: if finish() throws, the terminal event must
    // still report the real scan result instead of the initial "failed".
    state.status = outcome.status;
    input.central.finish(outcome.status, scanSummary(outcome));
  } catch {
    if (input.store.getScan(input.id) !== undefined) {
      try {
        input.central.finish("failed", undefined);
      } catch {
        // Ownership loss forbids further writes; preserve failed locally.
      }
    }
  } finally {
    await finishUiJob(input, state);
  }
};
