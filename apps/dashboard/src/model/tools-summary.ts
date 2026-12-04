import type {
  ApiFileRow,
  ApiScanDetail,
  ProgressDto,
  ScanStatus,
} from "../api/types.js";
import { errorStreamOf, errorWordsFor } from "./error-words.js";
import { hasPendingGateWork } from "./gate-lanes.js";
import { type LaneStatus, laneStatusOf } from "./lane-state.js";
import { settledForStream, settledOverall } from "./run-progress.js";
import { stalledStreams } from "./stall.js";

/** One tool row: counters, counter-read state, plain-word reason. */

export interface ToolLane {
  readonly stream: string;
  readonly status: LaneStatus;
  readonly glyph: string;
  readonly word: string;
  readonly checked: number;
  readonly skipped: number;
  readonly errors: number;
  readonly settled: number;
  readonly total: number;
  readonly remaining: number;
  readonly lastActivity?: number;
  readonly idleMinutes?: number;
  readonly dominantCode?: string;
  readonly reason?: string;
}

export interface ToolsSummary {
  readonly lanes: readonly ToolLane[];
  readonly settled: number;
  readonly total: number;
  readonly checkedByAll: number | undefined;
  readonly hasStalledOrFailed: boolean;
  readonly lane: (stream: string) => ToolLane | undefined;
}

interface ToolsInput {
  readonly checkedByAll?: number | undefined;
  readonly perStream: ApiScanDetail["coverage"];
  readonly selected: readonly string[];
  readonly now: number;
  readonly status: ScanStatus;
  readonly sinceAt: number;
  readonly totalFiles: number;
  readonly liveTotal?: number;
  readonly streamActivity?: ProgressDto["streamActivity"];
  readonly fileRows?: readonly ApiFileRow[];
  readonly gates?: ApiScanDetail["gates"];
}

const LANE_ORDER = ["agw", "pi", "oss"];

const MS_PER_MINUTE = 60_000;

const streamLabel = (stream: string): string =>
  stream === "agw" ? "Anonymization gateway" : stream === "pi" ? "Pi" : stream;

/** Render order: AGW, Pi, oss, then anything else alphabetically. */
const orderedStreams = (
  perStream: ToolsInput["perStream"],
  selected: readonly string[],
): readonly string[] => {
  const names = new Set([...selected, ...Object.keys(perStream)]);
  const known = LANE_ORDER.filter((stream) => names.has(stream));
  const rest = [...names]
    .filter((stream) => !LANE_ORDER.includes(stream))
    .sort((left, right) => left.localeCompare(right));
  return [...known, ...rest];
};

/** Most frequent error code on rows the stream failed, if any. */
const dominantCodeOf = (
  fileRows: readonly ApiFileRow[] | undefined,
  stream: string,
): string | undefined => {
  if (fileRows === undefined) {
    return undefined;
  }
  const counts = new Map<string, number>();
  for (const row of fileRows) {
    if (
      row.errorCode !== undefined &&
      errorStreamOf(row.streams, row.errorCode) === stream
    ) {
      counts.set(row.errorCode, (counts.get(row.errorCode) ?? 0) + 1);
    }
  }
  // eslint-disable-next-line no-restricted-syntax -- small-map max scan
  let top: string | undefined;
  // eslint-disable-next-line no-restricted-syntax -- small-map max scan
  let topCount = 0;
  for (const [code, count] of counts) {
    if (count > topCount) {
      top = code;
      topCount = count;
    }
  }
  return top;
};

const reasonOf = (
  stream: string,
  code: string | undefined,
): string | undefined => {
  if (code === undefined) {
    return undefined;
  }
  const words = errorWordsFor(code);
  return `${streamLabel(stream)} ${words.what}: ${words.why}. ${words.fix}`;
};

const idleOf = (
  last: number | undefined,
  sinceAt: number,
  now: number,
  stalled: boolean,
): number | undefined =>
  stalled ? Math.floor((now - (last ?? sinceAt)) / MS_PER_MINUTE) : undefined;

const DONE_WITH_ERRORS = "done-with-errors" as const;
const STOPPED_SHORT = "stopped-short" as const;

const wordOf = (status: LaneStatus, errors: number): string => {
  switch (status) {
    case "waiting":
      return "waiting";
    case "running":
      return "running";
    case "stalled":
      return "stalled";
    case "done":
      return "done";
    case "failed":
      return "failed";
    case DONE_WITH_ERRORS:
      return `done with ${errors} ${errors === 1 ? "error" : "errors"}`;
    case STOPPED_SHORT:
      return "stopped short";
  }
};

const glyphOf = (status: LaneStatus): string => {
  switch (status) {
    case "waiting":
      return "…";
    case "running":
      return "●";
    case "stalled":
      return "●";
    case "done":
      return "✓";
    case "failed":
      return "!";
    case DONE_WITH_ERRORS:
      return "!";
    case STOPPED_SHORT:
      return "■";
  }
};

const laneTotal = (input: ToolsInput): number =>
  input.liveTotal ?? input.totalFiles;

const errorInfoOf = (
  input: ToolsInput,
  stream: string,
  errors: number,
): { readonly dominantCode?: string; readonly reason?: string } => {
  const code = errors > 0 ? dominantCodeOf(input.fileRows, stream) : undefined;
  const reason = reasonOf(stream, code);
  return {
    ...(code === undefined ? {} : { dominantCode: code }),
    ...(reason === undefined ? {} : { reason }),
  };
};

const hasPendingWork = (
  input: ToolsInput,
  stream: string,
  settled: number,
  total: number,
): boolean => {
  const gate = input.gates?.[stream];
  return gate === undefined ? settled < total : hasPendingGateWork(gate);
};

const buildLane = (
  input: ToolsInput,
  stream: string,
  total: number,
  stalled: ReadonlySet<string>,
): ToolLane => {
  const coverage = input.perStream[stream];
  const checked = coverage?.checked ?? 0;
  const skipped = coverage?.skipped ?? 0;
  const errors = coverage?.errors ?? 0;
  const settled = settledForStream(coverage, total);
  const isStalled =
    stalled.has(stream) && hasPendingWork(input, stream, settled, total);
  const status = laneStatusOf({
    settled,
    total,
    checked,
    errors,
    stalled: isStalled,
    terminal: input.status !== "running",
  });
  const last = input.streamActivity?.[stream];
  const idle = idleOf(last, input.sinceAt, input.now, isStalled);
  return {
    ...errorInfoOf(input, stream, errors),
    stream,
    status,
    glyph: glyphOf(status),
    word: wordOf(status, errors),
    checked,
    skipped,
    errors,
    settled,
    total,
    remaining: Math.max(0, total - settled),
    ...(last === undefined ? {} : { lastActivity: last }),
    ...(idle === undefined ? {} : { idleMinutes: idle }),
  };
};

/** Lanes plus the overall settled counters for the Tools panel. */
export const summarizeTools = (input: ToolsInput): ToolsSummary => {
  const total = laneTotal(input);
  const names = orderedStreams(input.perStream, input.selected);
  const stalled = new Set(
    stalledStreams(
      input.streamActivity,
      input.now,
      input.status,
      names,
      input.sinceAt,
    ),
  );
  const lanes = names.map((stream) => buildLane(input, stream, total, stalled));
  const byStream = new Map(lanes.map((lane) => [lane.stream, lane]));
  return {
    lanes,
    settled: settledOverall(input.perStream, total),
    total,
    checkedByAll: input.checkedByAll,
    hasStalledOrFailed: lanes.some(
      (lane) =>
        lane.status === "stalled" ||
        lane.status === "failed" ||
        lane.status === STOPPED_SHORT ||
        lane.status === "done-with-errors",
    ),
    lane: (stream: string) => byStream.get(stream),
  };
};

/** Baseline for stall aging: first `scan`-phase event, else scan start. */
export const scanSinceAt = (
  phases: readonly { readonly name: string; readonly at: number }[],
  startedAt: number,
): number => phases.find((phase) => phase.name === "scan")?.at ?? startedAt;
