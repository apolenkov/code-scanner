import type { DetectorId, GateDto } from "@codescan/core";
import type { OssTool } from "@codescan/core";
import { isOssTool, OSS_TOOLS, sha256Hex } from "@codescan/core";
import type { HistoryFileRow, HistoryScanStatus, ScanRunRecord } from "@codescan/history";

import { isOssStreamKey } from "../contract/dto.js";
import { isSafeDetectorId } from "../read/read-snapshot.js";
import type { GatesInput } from "./gates.js";

const EMPTY_FILE = sha256Hex("");
const stopped = (status: string): boolean =>
  status === "stopped-manual" || status === "stopped-deadline";

export interface OriginalSelection {
  readonly streams: readonly string[];
  readonly ossTools?: readonly string[] | undefined;
}

const inScan = (key: string, request?: OriginalSelection): boolean => {
  if (request === undefined) return true;
  if (!key.startsWith("oss:")) return request.streams.includes(key);
  return (
    request.streams.includes("oss") &&
    (request.ossTools === undefined || request.ossTools.includes(key.slice("oss:".length)))
  );
};

export const latestSelectionRun = (
  runs: readonly ScanRunRecord[],
  key: string,
  request?: OriginalSelection,
): ScanRunRecord | undefined =>
  runs.findLast(
    (entry) =>
      (entry.kind === "scan" && inScan(key, request)) ||
      entry.streamKey === key ||
      (key.startsWith("oss:") && entry.streamKey === "oss"),
  );
const unfinished = (
  runs: readonly ScanRunRecord[],
  key: string,
  { live, request }: Pick<GatesInput, "live" | "request">,
): boolean => {
  const run = latestSelectionRun(runs, key, request);
  if (run?.kind !== "stream" || run.status === "completed") return false;
  return !(live && run === runs.at(-1) && run.status === "running");
};

export const unfinishedTools = (
  runs: readonly ScanRunRecord[],
  live = false,
  request?: OriginalSelection,
): readonly OssTool[] =>
  OSS_TOOLS.filter((tool) => unfinished(runs, `oss:${tool}`, { live, request }));

const lastStreamStopped = (
  runs: readonly ScanRunRecord[],
  stream: string,
  request?: OriginalSelection,
): boolean =>
  stream === "oss"
    ? unfinishedTools(runs, false, request).length > 0
    : unfinished(runs, stream, { live: false, request });

/** The first read could not open the file, so no stream received it. A row
 * where some stream already holds "error" failed on a later read: its
 * skipped streams were skipped on their own. */
export const neverRead = (row: HistoryFileRow): boolean =>
  row.verdict === "error" &&
  (row.errorCode === "file-path-encoding" ||
    row.errorCode === "file-stat-failed" ||
    row.errorCode === "file-read-failed") &&
  ![...row.streams.values()].includes("error");

export const eligibleSkip = (row: HistoryFileRow, stream: string): boolean => {
  if (neverRead(row)) return false;
  if (row.skipReason !== undefined && row.skipReason !== "detector-skip") return false;
  if ((stream === "agw" || stream === "pi") && row.sha256 === EMPTY_FILE) return false;
  return (
    stream !== "pi" ||
    row.piReason === undefined ||
    row.piReason === "scan-stopped" ||
    row.piReason === "detector-skip"
  );
};

export const stoppedStreams = (
  record: {
    readonly request?: OriginalSelection | undefined;
    readonly streams: readonly string[];
    readonly status: HistoryScanStatus;
  },
  runs: readonly ScanRunRecord[],
): readonly string[] =>
  record.streams.filter(
    (stream) => stopped(record.status) || lastStreamStopped(runs, stream, record.request),
  );

const hasWaitingFile = (
  files: readonly HistoryFileRow[],
  stream: string,
  run: ScanRunRecord | undefined,
) => {
  const interrupted = run !== undefined && stopped(run.status);
  return (
    files.length === 0 ||
    files.some((row) =>
      row.streams.get(stream) === "error" ? interrupted : eligibleSkip(row, stream),
    )
  );
};

export const waitingStreams = ({
  live = false,
  request,
  skipped,
  streams,
  runs,
  files,
}: {
  readonly request?: OriginalSelection | undefined;
  readonly live?: boolean;
  readonly skipped: readonly string[];
  readonly streams: readonly string[];
  readonly runs: readonly ScanRunRecord[];
  readonly files: readonly HistoryFileRow[];
}): readonly string[] => [
  ...skipped,
  ...streams.filter(
    (stream) =>
      !skipped.includes(stream) &&
      (stream === "oss"
        ? unfinishedTools(runs, live, request).length > 0 &&
          (files.length === 0 || files.some((row) => eligibleSkip(row, stream)))
        : unfinished(runs, stream, { live, request }) &&
          hasWaitingFile(files, stream, latestSelectionRun(runs, stream, request))),
  ),
];

export const retryRunActive = (runs: readonly ScanRunRecord[], stream: string): boolean =>
  runs.some(
    (run) =>
      run.kind === "stream" &&
      run.status === "running" &&
      (run.streamKey === stream || (stream === "oss" && run.streamKey?.startsWith("oss") === true)),
  );

/** A skipped original selection has no separate stream run until its first retry. */
const pendingOssTool = (
  { runs, live, request }: GatesInput,
  original: readonly string[] | undefined,
): OssTool | undefined => {
  const unfinishedSelection = unfinishedTools(runs, live, request);
  const selection = unfinishedSelection.length > 0 ? unfinishedSelection : original;
  const tool = selection?.[0];
  return selection?.length === 1 && tool !== undefined && isOssTool(tool) ? tool : undefined;
};

const liveDetails = (input: GatesInput, key: string | undefined) => {
  if (!isOssStreamKey(key)) return { activeRetry: true };
  const activeTool = key.slice("oss:".length);
  const pendingTool = pendingOssTool(input, input.ossTools) ?? activeTool;
  return { activeRetry: true, activeTool, pendingTool };
};
export const retryDetails = (
  input: GatesInput,
  stream: string,
): Pick<GateDto, "pendingTool" | "activeRetry" | "activeTool"> => {
  const latest = input.runs.slice(-1);
  if (input.live && retryRunActive(latest, stream)) {
    return liveDetails(input, latest[0]?.streamKey);
  }
  if (stream !== "oss") return {};
  const original = input.skipped.includes(stream) ? input.ossTools : undefined;
  const tool = pendingOssTool(input, original);
  return tool === undefined ? {} : { pendingTool: tool };
};

export const selectedStreams = (
  source: Pick<GatesInput, "streams" | "runs">,
): readonly DetectorId[] => {
  const additions = source.runs.flatMap((run) =>
    run.kind === "stream" ? streamOf(run.streamKey) : [],
  );
  return [...new Set([...source.streams, ...additions])];
};
const streamOf = (key: string | undefined): string[] => {
  if (isOssStreamKey(key)) return ["oss"];
  return isSafeDetectorId(key) ? [key] : [];
};
