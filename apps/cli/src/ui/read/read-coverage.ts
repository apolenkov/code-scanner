// Coverage tallies for history badges and detail: per-stream file
// coverage recomputed from stored rows plus finding counts.

import type { Finding } from "@codescan/core";
import type { GroupStreamStatus, HistoryFileRow } from "@codescan/history";

import type { ApiScanCounts, ApiStreamCoverage } from "../cache-warning/dto.js";

export const countsFromRows = (
  findings: readonly Finding[],
  files: readonly HistoryFileRow[],
): ApiScanCounts => ({
  findings: findings.length,
  flagged: files.filter((f) => f.verdict === "flagged").length,
  files: files.length,
  bySeverity: {
    high: findings.filter((f) => f.severity === "high").length,
    medium: findings.filter((f) => f.severity === "medium").length,
    low: findings.filter((f) => f.severity === "low").length,
  },
});

/** Per-stream coverage in file units — same tally ScanOutcome.coverage
 * carries, recomputed from stored file rows (running scans have no
 * summary yet). */
const coverageAfterStatus = (
  current: ApiStreamCoverage = { checked: 0, skipped: 0, errors: 0 },
  status: GroupStreamStatus,
): ApiStreamCoverage => ({
  checked: current.checked + Number(status === "checked"),
  skipped: current.skipped + Number(status === "skipped"),
  errors: current.errors + Number(status === "error"),
});

/** The first read could not open the file, so no stream received it. A row
 * where some stream already holds "error" failed on a later read: its
 * skipped streams were skipped on their own. */
export const neverRead = (row: HistoryFileRow): boolean =>
  row.verdict === "error" &&
  (row.errorCode === "file-stat-failed" || row.errorCode === "file-read-failed") &&
  ![...row.streams.values()].includes("error");

/** Such a file stores "skipped" per stream; coverage and gates count it as
 * an error (spec dashboard-history-gates). */
export const statusForCoverage = (
  row: HistoryFileRow,
  status: GroupStreamStatus,
): GroupStreamStatus => (status === "skipped" && neverRead(row) ? "error" : status);

export const coverageFromFiles = (
  files: readonly HistoryFileRow[],
): Record<string, ApiStreamCoverage> => {
  const pairs = files.flatMap((row) =>
    [...row.streams].map(([stream, status]) => [stream, statusForCoverage(row, status)] as const),
  );
  const tallies = Array.from(
    Map.groupBy(pairs, ([stream]) => stream),
    ([stream, group]) =>
      [
        stream,
        group.reduce((coverage, [, status]) => coverageAfterStatus(coverage, status), {
          checked: 0,
          skipped: 0,
          errors: 0,
        }),
      ] as const,
  );
  // Null prototype: a custom detector id can be `__proto__`, and a plain
  // object would read back Object.prototype on a miss instead of `undefined`.
  return Object.assign(
    Object.create(null) as Record<string, ApiStreamCoverage>,
    Object.fromEntries(tallies),
  );
};

/** Exact path intersection across selected, persisted and live streams.
 * The caller supplies the same complete ledger snapshot used by gates. */
export const checkedByAllFromFiles = (
  files: readonly HistoryFileRow[],
  selected: readonly string[],
  live: Readonly<Record<string, ApiStreamCoverage>> = {},
): number => {
  const streams = new Set([
    ...selected,
    ...Object.keys(live),
    ...files.flatMap((row) => [...row.streams.keys()]),
  ]);
  if (streams.size === 0) return 0;
  const participants = [...streams];
  return files.filter((row) =>
    participants.every((stream) => row.streams.get(stream) === "checked"),
  ).length;
};
