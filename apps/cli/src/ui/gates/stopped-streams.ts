import { sha256Hex } from "@codescan/core";
import type { HistoryFileRow, HistoryScanStatus, ScanRunRecord } from "@codescan/history";

const EMPTY_FILE = sha256Hex("");
const stopped = (status: string): boolean =>
  status === "stopped-manual" || status === "stopped-deadline";

// Another tool finishing does not settle this one. A full resume supersedes
// older stream runs. Legacy rows may have no per-file reason.
const lastStreamStopped = (runs: readonly ScanRunRecord[], stream: string): boolean => {
  const run = runs.findLast(
    (entry) =>
      entry.kind === "scan" ||
      entry.streamKey === stream ||
      (stream === "oss" && entry.streamKey?.startsWith("oss:") === true),
  );
  return run?.kind === "stream" && stopped(run.status);
};

/** The first read could not open the file, so no stream received it. A row
 * where some stream already holds "error" failed on a later read: its
 * skipped streams were skipped on their own. */
export const neverRead = (row: HistoryFileRow): boolean =>
  row.verdict === "error" &&
  (row.errorCode === "file-stat-failed" || row.errorCode === "file-read-failed") &&
  ![...row.streams.values()].includes("error");

export const eligibleSkip = (row: HistoryFileRow, stream: string): boolean => {
  if (neverRead(row)) return false;
  if (row.skipReason !== undefined && row.skipReason !== "detector-skip") return false;
  if (stream === "agw" && row.sha256 === EMPTY_FILE) return false;
  return (
    stream !== "pi" ||
    row.piReason === undefined ||
    row.piReason === "scan-stopped" ||
    row.piReason === "detector-skip"
  );
};

export const stoppedStreams = (
  record: { readonly streams: readonly string[]; readonly status: HistoryScanStatus },
  runs: readonly ScanRunRecord[],
): readonly string[] =>
  record.streams.filter((stream) => stopped(record.status) || lastStreamStopped(runs, stream));

export const waitingStreams = ({
  skipped,
  streams,
  runs,
  files,
}: {
  readonly skipped: readonly string[];
  readonly streams: readonly string[];
  readonly runs: readonly ScanRunRecord[];
  readonly files: readonly HistoryFileRow[];
}): readonly string[] => [
  ...skipped,
  ...streams.filter(
    (stream) =>
      !skipped.includes(stream) &&
      lastStreamStopped(runs, stream) &&
      files.some((row) => row.streams.get(stream) === "skipped" && eligibleSkip(row, stream)),
  ),
];
