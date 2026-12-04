// Shared central-history lease, pulse, and mode-aware scan-run writer.
// The lease lifecycle lives in central-lease.ts and the callback bodies
// in central-run-api.ts — the public surface stays here so consumers
// keep a single import point.

import { randomUUID } from "node:crypto";

import type {
  DetectorId,
  PiGateSummary,
  PiReportData,
  ScanTimings,
  ScanUsage,
} from "@codescan/core";
import type {
  HistoryStore,
  OpenScanInput,
  ScanRequestSnapshot,
} from "@codescan/history";
import { defaultHistoryPath, openHistory } from "@codescan/history";

import type { RunHistory } from "./central-history.js";
import {
  acquireCentralLease,
  CentralHistoryError,
  createLeaseSession,
  UNAVAILABLE,
} from "./central-lease.js";
import { centralRunApi } from "./central-run-api.js";

export { CentralHistoryError };

export interface RunHistorySummary {
  readonly durationMs: number;
  readonly usage: ScanUsage;
  readonly pi?: PiReportData;
  /** The resolved gate state + live-call usage — the same block
   * summary.json carries (spec pi-classifier-gate). */
  readonly piGate?: PiGateSummary;
  readonly timings?: ScanTimings;
  readonly counts: {
    readonly files: number;
    readonly findings: number;
    readonly flagged: number;
    readonly clean: number;
    readonly skipped: number;
    readonly errors: number;
  };
}

interface OpenCentralStreamRunInput {
  readonly streamKey: DetectorId;
  readonly detectorFp: string;
  readonly inputFp: string;
  readonly startedAt?: number;
  readonly doneAtStart?: number;
}

interface OpenCentralRunOptions {
  readonly historyPath?: string | undefined;
  readonly scanId?: string | undefined;
  readonly queueTicketId?: string;
}

export interface CentralRun extends RunHistory {
  readonly recordCachePermissionsWarning: () => void;
  readonly scanId: string;
  readonly owner: string;
  readonly assertOwned: () => void;
  readonly openScan: (
    input: Omit<OpenScanInput, "id" | "request"> & {
      readonly request: ScanRequestSnapshot;
    },
  ) => number;
  readonly resumeScan: (input?: {
    readonly startedAt?: number;
    readonly rebase?: {
      readonly configHash: string;
      readonly request: ScanRequestSnapshot;
    };
  }) => number;
  readonly openStreamRun: (input: OpenCentralStreamRunInput) => number;
  readonly mergeStreamSkipped: (
    detectorId: DetectorId,
    paths: readonly string[],
  ) => void;
}

/** Opens the process-wide scan history database. */
const openCentralHistory = (historyPath?: string): HistoryStore =>
  openHistory(historyPath ?? defaultHistoryPath());

/** Acquires the cross-process lease synchronously, before the caller's next
 * await, and pulses it through preflight and detector construction.
 * @testOnly Direct lease harness for failure and fencing tests. */
export const beginCentralRun = (
  store: HistoryStore,
  controller: AbortController,
  requestedScanId?: string,
  queueTicketId?: string,
): CentralRun => {
  const scanId = requestedScanId ?? queueTicketId ?? randomUUID();
  const owner = randomUUID();
  acquireCentralLease(store, scanId, owner, queueTicketId);
  return centralRunApi(createLeaseSession(store, scanId, owner, controller));
};

/** Opens central history and starts a lease in one guarded operation. */
export const openCentralRun = (
  controller: AbortController,
  options: OpenCentralRunOptions = {},
): CentralRun => {
  const store = (() => {
    try {
      return openCentralHistory(options.historyPath);
    } catch (error) {
      throw new CentralHistoryError(UNAVAILABLE, error);
    }
  })();
  return beginCentralRun(
    store,
    controller,
    options.scanId,
    options.queueTicketId,
  );
};
