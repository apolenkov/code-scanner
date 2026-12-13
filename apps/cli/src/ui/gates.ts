// Per-stream gate state for the dashboard gate lanes. `skipped`
// means skipped while the scan still runs, `awaiting-finish` means
// skipped on a finished scan, `retrying` means a retry job is live or
// tails are waiting for one. `attempt` is the current (live) or last
// (exhausted) retry round; absent when unknown.

import type { DetectorId } from "@codescan/core";
import type {
  HistoryFileRow,
  HistoryScanStatus,
  ScanRunRecord,
} from "@codescan/history";

import { neverRead, statusForCoverage } from "./read-coverage.js";
import type { RunManager } from "./run-operations.js";

export interface GateDto {
  readonly state:
    "running" | "ok" | "errors" | "skipped" | "awaiting-finish" | "retrying";
  readonly errors: number;
  readonly pendingFiles: number;
  readonly attempt?: number;
  readonly maxAttempts?: number;
  readonly lastError?: string;
}

/** Lane input shape.
 * @testOnly Gate-lane unit contour. */
export interface GatesInput {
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

/** Errors as the coverage counts them; `retryable` leaves out unread files,
 * which no stream retry picks up. */
const tallyFor = (
  files: readonly HistoryFileRow[],
  stream: string,
): { errors: number; retryable: number; lastError?: string } => {
  const codes = new Map<string, number>();
  let errors = 0;
  let retryable = 0;
  for (const row of files) {
    const stored = row.streams.get(stream);
    if (stored === undefined || statusForCoverage(row, stored) !== "error")
      continue;
    errors += 1;
    retryable += Number(stored === "error");
    if (row.errorCode !== undefined) {
      codes.set(row.errorCode, (codes.get(row.errorCode) ?? 0) + 1);
    }
  }
  const top = [...codes].sort(
    ([codeA, countA], [codeB, countB]) =>
      countB - countA || (codeA < codeB ? -1 : codeA > codeB ? 1 : 0),
  )[0];
  return {
    errors,
    retryable,
    ...(top === undefined ? {} : { lastError: top[0] }),
  };
};

const isTailRow = (
  row: HistoryFileRow,
  stream: string,
  skipped: readonly string[],
): boolean => {
  // A known read failure produced no stream verdict at all: no retry can
  // pick it up, so it is an error in coverage but never a pending tail —
  // not even for a stream missing from the row (spec dashboard-history-gates).
  if (neverRead(row)) return false;
  const status = row.streams.get(stream);
  if (status === undefined) return true;
  if (status === "error") return true;
  if (status === "skipped") return skipped.includes(stream);
  return false;
};

const pendingFor = (
  files: readonly HistoryFileRow[],
  stream: string,
  skipped: readonly string[],
  manifestTotal: number | undefined,
): number => {
  const tails = files.filter((row) => isTailRow(row, stream, skipped)).length;
  const total = manifestTotal ?? files.length;
  return tails + Math.max(0, total - files.length);
};

const retryRunActive = (
  runs: readonly ScanRunRecord[],
  stream: string,
): boolean =>
  runs.some(
    (run) =>
      run.kind === "stream" &&
      run.status === "running" &&
      (run.streamKey === stream ||
        (stream === "oss" && run.streamKey?.startsWith("oss") === true)),
  );

const gateState = (args: {
  readonly skipped: boolean;
  readonly runningScan: boolean;
  readonly retrying: boolean;
  readonly errors: number;
  readonly pendingFiles: number;
  readonly live: boolean;
}): GateDto["state"] => {
  if (args.skipped) return args.runningScan ? "skipped" : "awaiting-finish";
  if (args.retrying && args.pendingFiles > 0) return "retrying";
  if (args.errors > 0) return "errors";
  if (args.runningScan || args.live) {
    return args.pendingFiles > 0 ? "running" : "ok";
  }
  return args.pendingFiles > 0 ? "retrying" : "ok";
};

const gateAttempt = (
  stream: string,
  errors: number,
  maxAttempts: number | undefined,
  retryAttempts: ReadonlyMap<string, number> | undefined,
): Pick<GateDto, "attempt" | "maxAttempts"> => {
  const round = retryAttempts?.get(stream);
  const budget =
    maxAttempts === undefined || maxAttempts <= 0 ? undefined : maxAttempts;
  if (round !== undefined) {
    return {
      attempt: round,
      ...(budget === undefined ? {} : { maxAttempts: budget }),
    };
  }
  if (errors > 0 && budget !== undefined) {
    // Every round is spent and errors remain.
    return { attempt: budget, maxAttempts: budget };
  }
  return budget === undefined ? {} : { maxAttempts: budget };
};

/** @testOnly Gate-lane unit contour.
 * Derives one gate lane per stream: record streams first, then any
 * additionally skipped stream. */
export const computeGates = (input: GatesInput): Record<string, GateDto> => {
  const runningScan = input.status === "running";
  const liveRetry = input.live && !runningScan;
  const streams = [...input.streams];
  for (const skipped of input.skipped) {
    if (!streams.includes(skipped)) {
      streams.push(skipped);
    }
  }
  // Null prototype: a custom detector id can be `__proto__`.
  const gates = Object.create(null) as Record<string, GateDto>;
  for (const stream of streams) {
    const { errors, retryable, lastError } = tallyFor(input.files, stream);
    const pendingFiles = pendingFor(
      input.files,
      stream,
      input.skipped,
      input.manifestTotal,
    );
    gates[stream] = {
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
      ...gateAttempt(stream, retryable, input.maxAttempts, input.retryAttempts),
      ...(lastError === undefined ? {} : { lastError }),
    };
  }
  return gates;
};

/** Minimal structural surface computeGates needs — every UiReadStore,
 * RunManager and ScanRecord satisfies it, so detail and progress share
 * this single entry point. */
interface GatesStore {
  readonly consolidatedFiles: (scanId: string) => readonly HistoryFileRow[];
  readonly scanRuns: (scanId: string) => readonly ScanRunRecord[];
  readonly manifest?: (
    scanId: string,
  ) => readonly { readonly path: string }[] | undefined;
}

type GatesManager = Pick<
  RunManager,
  "progress" | "retryAttempts" | "retryMaxAttempts"
>;

interface GatesRecord {
  readonly id: string;
  readonly streams: readonly DetectorId[];
  readonly status: HistoryScanStatus;
  readonly streamState?: { readonly skipped: readonly string[] } | undefined;
}

export const gatesForScan = (
  store: GatesStore,
  manager: GatesManager | undefined,
  record: GatesRecord,
  preloaded?: {
    readonly files?: readonly HistoryFileRow[];
    readonly runs?: readonly ScanRunRecord[];
  },
): Record<string, GateDto> => {
  const live = manager?.progress(record.id);
  const attempts = manager?.retryAttempts?.(record.id);
  const manifest = store.manifest?.(record.id);
  return computeGates({
    files: preloaded?.files ?? store.consolidatedFiles(record.id),
    streams: record.streams,
    runs: preloaded?.runs ?? store.scanRuns(record.id),
    status: record.status,
    skipped: record.streamState?.skipped ?? [],
    live: live !== undefined,
    ...(manager?.retryMaxAttempts === undefined
      ? {}
      : { maxAttempts: manager.retryMaxAttempts }),
    ...(attempts === undefined ? {} : { retryAttempts: attempts }),
    ...(manifest === undefined ? {} : { manifestTotal: manifest.length }),
  });
};
