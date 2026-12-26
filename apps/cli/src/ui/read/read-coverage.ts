// Coverage tallies for history badges and detail: per-stream file
// coverage recomputed from stored rows plus finding counts.

import type { Finding } from "@codescan/core";
import type { GroupStreamStatus, HistoryFileRow } from "@codescan/history";

import type { ApiScanCounts, ApiStreamCoverage } from "../contract/dto.js";
import { eligibleSkip, neverRead } from "../gates/stopped-streams.js";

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
  status: GroupStreamStatus | undefined,
): ApiStreamCoverage => ({
  checked: current.checked + Number(status === "checked"),
  skipped: current.skipped + Number(status === "skipped"),
  errors: current.errors + Number(status === "error"),
});

/** Such a file stores "skipped" per stream; coverage and gates count it as
 * an error (spec dashboard-history-gates). */
export const statusForCoverage = (
  row: HistoryFileRow,
  status: GroupStreamStatus,
): GroupStreamStatus => (status === "skipped" && neverRead(row) ? "error" : status);

const coveragePairs = (files: readonly HistoryFileRow[], stopped: readonly string[]) =>
  files.flatMap((row) =>
    [...row.streams].map(([stream, stored]) => {
      const status = statusForCoverage(row, stored);
      const pending = status === "skipped" && stopped.includes(stream) && eligibleSkip(row, stream);
      return [stream, pending ? undefined : status] as const;
    }),
  );

export const coverageFromFiles = (
  files: readonly HistoryFileRow[],
  stopped: readonly string[] = [],
): Record<string, ApiStreamCoverage> => {
  const pairs = coveragePairs(files, stopped);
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
