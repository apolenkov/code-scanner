// Shared central-history lease, pulse, and mode-aware scan-run writer.
// The lease lifecycle lives in lease.ts and the callback bodies
// in run-api.ts — the public surface stays here so consumers
// keep a single import point.

import { randomUUID } from "node:crypto";

import type { DetectorId, PiReportData, ScanTimings, ScanUsage } from "@codescan/core";
import type { HistoryStore, OpenScanInput, ScanRequestSnapshot } from "@codescan/history";
import { defaultHistoryPath, openHistory } from "@codescan/history";

import type { RunHistory } from "./history.js";
import {
  acquireCentralLease,
  CentralHistoryError,
  createLeaseSession,
  isCentralHistoryError,
  UNAVAILABLE,
} from "./lease.js";
import { centralRunApi } from "./run-api.js";

export { isCentralHistoryError };

export interface RunHistorySummary {
  readonly durationMs: number;
  readonly usage: ScanUsage;
  readonly pi?: PiReportData;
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
  readonly mergeStreamSkipped: (detectorId: DetectorId, paths: readonly string[]) => void;
}

/** Opens the process-wide scan history database. */
const openCentralHistory = (historyPath?: string): HistoryStore =>
  openHistory(historyPath ?? defaultHistoryPath());

interface BeginCentralRunOptions {
  readonly scanId?: string | undefined;
  readonly queueTicketId?: string | undefined;
}

const normalizeBeginOptions = (
  options: string | BeginCentralRunOptions | undefined,
): BeginCentralRunOptions => {
  if (typeof options === "string") return { scanId: options };
  return options ?? {};
};

/** Acquires the cross-process lease synchronously, before the caller's next
 * await, and pulses it through preflight and detector construction.
 * @testOnly Direct lease harness for failure and fencing tests. */
export const beginCentralRun = (
  store: HistoryStore,
  controller: AbortController,
  options?: string | BeginCentralRunOptions,
): CentralRun => {
  const resolved = normalizeBeginOptions(options);
  const scanId = resolved.scanId ?? resolved.queueTicketId ?? randomUUID();
  const owner = randomUUID();
  acquireCentralLease({
    store,
    scanId,
    owner,
    ...(resolved.queueTicketId === undefined ? {} : { queueTicketId: resolved.queueTicketId }),
  });
  return centralRunApi(createLeaseSession({ store, scanId, owner, controller }));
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
  return beginCentralRun(store, controller, {
    ...(options.scanId === undefined ? {} : { scanId: options.scanId }),
    ...(options.queueTicketId === undefined ? {} : { queueTicketId: options.queueTicketId }),
  });
};
