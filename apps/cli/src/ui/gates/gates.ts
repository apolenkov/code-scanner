// Per-stream gate state for the dashboard gate lanes. `skipped`
// means skipped while the scan still runs, `awaiting-finish` means
// skipped on a finished scan, `retrying` means a retry job is live or
// tails are waiting for one. `attempt` is the current (live) or last
// (exhausted) retry round; absent when unknown.

import type { DetectorId, GateDto } from "@codescan/core";
import type { HistoryFileRow, HistoryScanStatus, ScanRunRecord } from "@codescan/history";

import { statusForCoverage } from "../read/read-coverage.js";
import type { RunManager } from "../run-manager/run-operations.js";
import {
  eligibleSkip,
  neverRead,
  type OriginalSelection,
  retryDetails,
  retryRunActive,
  selectedStreams,
  stoppedStreams,
  waitingStreams,
} from "./stopped-streams.js";

export type { GateDto };

/** Lane input shape. */
export interface GatesInput {
  readonly request?: OriginalSelection | undefined;
  readonly ossTools?: readonly string[] | undefined;
  readonly files: readonly HistoryFileRow[];
  /** All ever-enabled streams (scans.streams_json only grows). */
  readonly streams: readonly DetectorId[];
  readonly runs: readonly ScanRunRecord[];
  readonly status: HistoryScanStatus;
  /** Skipped streams from the v10 ledger. */
  readonly skipped: readonly string[];
  /** A local job is active on the scan. */
  readonly live: boolean;
  /** Configured post-pass retry rounds (>0). */
  readonly maxAttempts?: number;
  /** Live retry rounds per stream (1-based). */
  readonly retryAttempts?: ReadonlyMap<string, number>;
  /** Tracked-file denominator for pending counts: undispatched groups
   * have no file rows yet, so live scans read it from the manifest.
   * Absent (legacy scans) falls back to the row count. */
  readonly manifestTotal?: number;
}

const errorRowsFor = (
  files: readonly HistoryFileRow[],
  stream: string,
): readonly HistoryFileRow[] =>
  files.filter((row) => {
    const stored = row.streams.get(stream);
    return stored !== undefined && statusForCoverage(row, stored) === "error";
  });

const compareCodeCounts = (
  [codeA, countA]: readonly [string, number],
  [codeB, countB]: readonly [string, number],
): number => {
  if (countA !== countB) return countB - countA;
  if (codeA === codeB) return 0;
  return codeA < codeB ? -1 : 1;
};

/** Errors as the coverage counts them; `retryable` leaves out unread files,
 * which no stream retry picks up. */
const tallyFor = (
  files: readonly HistoryFileRow[],
  stream: string,
): { errors: number; retryable: number; lastError?: string } => {
  const errorRows = errorRowsFor(files, stream);
  const retryable = errorRows.filter((row) => row.streams.get(stream) === "error").length;
  const codePairs = errorRows.flatMap((row) =>
    row.errorCode === undefined ? [] : [[row.errorCode, 1] as const],
  );
  const codes = new Map(
    Array.from(
      Map.groupBy(codePairs, ([code]) => code),
      ([code, group]) => [code, group.length] as const,
    ),
  );
  const top = [...codes.entries()].sort(compareCodeCounts)[0];
  return {
    errors: errorRows.length,
    retryable,
    ...(top === undefined ? {} : { lastError: top[0] }),
  };
};

const isTailRow = (row: HistoryFileRow, stream: string, skipped: readonly string[]): boolean => {
  // A known read failure produced no stream verdict at all: no retry can
  // pick it up, so it is an error in coverage but never a pending tail —
  // not even for a stream missing from the row (spec dashboard-history-gates).
  if (neverRead(row)) return false;
  const status = row.streams.get(stream);
  if (status === undefined) return true;
  if (status === "error") return true;
  if (status === "skipped") return skipped.includes(stream) && eligibleSkip(row, stream);
  return false;
};

interface PendingForInput {
  readonly files: readonly HistoryFileRow[];
  readonly stream: string;
  readonly skipped: readonly string[];
  readonly manifestTotal: number | undefined;
}

const pendingFor = ({ files, stream, skipped, manifestTotal }: PendingForInput): number => {
  const tails = files.filter((row) => isTailRow(row, stream, skipped)).length;
  const total = manifestTotal ?? files.length;
  return tails + Math.max(0, total - files.length);
};

interface GateStateArgs {
  readonly skipped: boolean;
  readonly runningScan: boolean;
  readonly retrying: boolean;
  readonly errors: number;
  readonly pendingFiles: number;
  readonly live: boolean;
}

const skippedState = (runningScan: boolean): GateDto["state"] =>
  runningScan ? "skipped" : "awaiting-finish";

const remainingGateState = (args: GateStateArgs): GateDto["state"] => {
  if (args.runningScan || args.live) {
    return args.pendingFiles > 0 ? "running" : "ok";
  }
  return args.pendingFiles > 0 ? "retrying" : "ok";
};

const gateState = (args: GateStateArgs): GateDto["state"] => {
  if (args.skipped) return skippedState(args.runningScan);
  if (args.retrying && args.pendingFiles > 0) return "retrying";
  if (args.errors > 0) return "errors";
  return remainingGateState(args);
};

interface GateAttemptInput {
  readonly stream: string;
  readonly errors: number;
  readonly maxAttempts: number | undefined;
  readonly retryAttempts: ReadonlyMap<string, number> | undefined;
}

const budgetOf = (maxAttempts: number | undefined): number | undefined =>
  maxAttempts === undefined || maxAttempts <= 0 ? undefined : maxAttempts;

const attemptWithRound = (
  round: number,
  budget: number | undefined,
): Pick<GateDto, "attempt" | "maxAttempts"> => ({
  attempt: round,
  ...(budget === undefined ? {} : { maxAttempts: budget }),
});

const attemptAfterRounds = (
  errors: number,
  budget: number | undefined,
): Pick<GateDto, "attempt" | "maxAttempts"> => {
  if (errors > 0 && budget !== undefined) {
    // Every round is spent and errors remain.
    return { attempt: budget, maxAttempts: budget };
  }
  return budget === undefined ? {} : { maxAttempts: budget };
};

const gateAttempt = ({
  stream,
  errors,
  maxAttempts,
  retryAttempts,
}: GateAttemptInput): Pick<GateDto, "attempt" | "maxAttempts"> => {
  const round = retryAttempts?.get(stream);
  const budget = budgetOf(maxAttempts);
  return round === undefined ? attemptAfterRounds(errors, budget) : attemptWithRound(round, budget);
};

interface GateForInput {
  readonly input: GatesInput;
  readonly stream: string;
  readonly runningScan: boolean;
  readonly liveRetry: boolean;
  readonly pendingStreams: readonly string[];
}

const gateFor = (args: GateForInput): GateDto => {
  const { input, stream, runningScan, liveRetry, pendingStreams } = args;
  const { errors, retryable, lastError } = tallyFor(input.files, stream);
  const pendingFiles = pendingFor({
    files: input.files,
    stream,
    skipped: pendingStreams,
    manifestTotal: input.manifestTotal,
  });
  return {
    state: gateState({
      skipped: input.skipped.includes(stream),
      runningScan,
      retrying: liveRetry || retryRunActive(input.runs, stream),
      errors,
      pendingFiles,
      live: input.live,
    }),
    errors,
    pendingFiles,
    ...retryDetails(input, stream, pendingFiles),
    ...gateAttempt({
      stream,
      errors: retryable,
      maxAttempts: input.maxAttempts,
      retryAttempts: input.retryAttempts,
    }),
    ...(lastError === undefined ? {} : { lastError }),
  };
};

/** @testOnly Gate-lane unit contour.
 * Derives one gate lane per stream: record streams first, then any
 * additionally skipped stream. */
export const computeGates = (source: GatesInput): Record<string, GateDto> => {
  const streamsWithRuns = selectedStreams(source);
  const input = {
    ...source,
    streams: streamsWithRuns,
    skipped: waitingStreams({ ...source, streams: streamsWithRuns }),
  };
  const runningScan = input.status === "running";
  const liveRetry = input.live && !runningScan;
  const pendingStreams = [...input.skipped, ...stoppedStreams(input, input.runs)];
  const streams = [...new Set([...input.streams, ...input.skipped])];
  // Null prototype: a custom detector id can be `__proto__`.
  return Object.assign(
    Object.create(null) as Record<string, GateDto>,
    Object.fromEntries(
      streams.map((stream) => [
        stream,
        gateFor({ input, stream, runningScan, liveRetry, pendingStreams }),
      ]),
    ),
  );
};

/** Minimal structural surface computeGates needs — every UiReadStore,
 * RunManager and ScanRecord satisfies it, so detail and progress share
 * this single entry point. */
interface GatesStore {
  readonly lockState?: (id: string) => { readonly live: boolean } | undefined;
  readonly consolidatedFiles: (scanId: string) => readonly HistoryFileRow[];
  readonly scanRuns: (scanId: string) => readonly ScanRunRecord[];
  readonly manifestSize?: (scanId: string) => number | undefined;
  readonly manifest?: (scanId: string) => readonly { readonly path: string }[] | undefined;
}

type GatesManager = Pick<RunManager, "progress" | "retryAttempts" | "retryMaxAttempts">;

interface GatesRecord {
  readonly request?: OriginalSelection | undefined;
  readonly id: string;
  readonly streams: readonly DetectorId[];
  readonly status: HistoryScanStatus;
  readonly streamState?: { readonly skipped: readonly string[] } | undefined;
}

export interface GatesForScanInput {
  readonly store: GatesStore;
  readonly manager: GatesManager | undefined;
  readonly record: GatesRecord;
  readonly preloaded?: {
    readonly files?: readonly HistoryFileRow[];
    readonly runs?: readonly ScanRunRecord[];
  };
}

const manifestSize = (store: GatesStore, id: string) =>
  store.manifestSize === undefined ? store.manifest?.(id)?.length : store.manifestSize(id);
export const gatesForScan = ({
  store,
  manager,
  record,
  preloaded,
}: GatesForScanInput): Record<string, GateDto> => {
  const live = manager?.progress(record.id);
  const attempts = manager?.retryAttempts?.(record.id);
  const manifest = manifestSize(store, record.id);
  const runs = preloaded?.runs ?? store.scanRuns(record.id);
  const running = runs.at(-1)?.status === "running";
  return computeGates({
    files: preloaded?.files ?? store.consolidatedFiles(record.id),
    streams: record.streams,
    runs,
    status: record.status,
    request: record.request,
    ossTools: record.request?.ossTools,
    skipped: record.streamState?.skipped ?? [],
    live: live !== undefined || (running && store.lockState?.(record.id)?.live === true),
    ...(manager?.retryMaxAttempts === undefined ? {} : { maxAttempts: manager.retryMaxAttempts }),
    ...(attempts === undefined ? {} : { retryAttempts: attempts }),
    ...(manifest === undefined ? {} : { manifestTotal: manifest }),
  });
};
