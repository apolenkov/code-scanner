import type {
  ApiFileRow,
  ApiScanDetail,
  GateDto,
  ProgressDto,
  ScanStatus,
} from "../../api/types.js";
import { errorStreamOf, errorWordsFor } from "../errors/error-words.js";
import { streamLabel } from "../scan/stream-labels.js";
import { hasPendingGateWork, orderGateStreams } from "./gate-lanes.js";
import { type LaneStatus, laneStatusOf } from "./lane-state.js";
import { settledForStream, settledOverall } from "./run/run-progress.js";
import { stalledStreams } from "./run/stall.js";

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
  readonly perStream: ApiScanDetail["coverage"];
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

const MS_PER_MINUTE = 60_000;

const failedCodes = (fileRows: readonly ApiFileRow[], stream: string): readonly string[] =>
  fileRows.flatMap((row) => {
    if (row.errorCode === undefined) {
      return [];
    }
    return errorStreamOf(row.streams, row.errorCode) === stream ? [row.errorCode] : [];
  });

/** Most frequent error code on rows the stream failed, if any. */
const dominantCodeOf = (
  fileRows: readonly ApiFileRow[] | undefined,
  stream: string,
): string | undefined => {
  if (fileRows === undefined) {
    return undefined;
  }
  const grouped = Map.groupBy(failedCodes(fileRows, stream), (code) => code);
  const ranked = Array.from(grouped, ([code, list]) => ({ code, count: list.length })).toSorted(
    (left, right) => right.count - left.count,
  );
  return ranked.at(0)?.code;
};

const reasonOf = (stream: string, code: string | undefined): string | undefined => {
  if (code === undefined) {
    return undefined;
  }
  const words = errorWordsFor(code);
  return `${streamLabel(stream)} ${words.what}: ${words.why}. ${words.fix}`;
};

interface IdleArgs {
  readonly last: number | undefined;
  readonly sinceAt: number;
  readonly now: number;
  readonly stalled: boolean;
}

const idleOf = ({ last, sinceAt, now, stalled }: IdleArgs): number | undefined =>
  stalled ? Math.floor((now - (last ?? sinceAt)) / MS_PER_MINUTE) : undefined;

const DONE_WITH_ERRORS = "done-with-errors" as const;
const STOPPED_SHORT = "stopped-short" as const;

const WORDS: Readonly<Record<LaneStatus, (errors: number) => string>> = {
  waiting: () => "waiting",
  running: () => "running",
  stalled: () => "stalled",
  done: () => "done",
  failed: () => "failed",
  [DONE_WITH_ERRORS]: (errors) =>
    `done with ${String(errors)} ${errors === 1 ? "error" : "errors"}`,
  [STOPPED_SHORT]: () => "stopped short",
};

const GLYPHS: Readonly<Record<LaneStatus, string>> = {
  waiting: "…",
  running: "●",
  stalled: "●",
  done: "✓",
  failed: "!",
  [DONE_WITH_ERRORS]: "!",
  [STOPPED_SHORT]: "■",
};

const wordOf = (status: LaneStatus, errors: number): string => WORDS[status](errors);

const glyphOf = (status: LaneStatus): string => GLYPHS[status];

const laneTotal = (input: ToolsInput): number => input.liveTotal ?? input.totalFiles;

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

const hasPendingWork = (gate: GateDto | undefined, settled: number, total: number): boolean =>
  gate === undefined ? settled < total : hasPendingGateWork(gate);

interface BuildLaneArgs {
  readonly input: ToolsInput;
  readonly stream: string;
  readonly total: number;
  readonly stalled: ReadonlySet<string>;
}

interface LaneCounts {
  readonly checked: number;
  readonly skipped: number;
  readonly errors: number;
}

const coverageOf = (input: ToolsInput, stream: string): LaneCounts => {
  const coverage = input.perStream[stream];
  return {
    checked: coverage?.checked ?? 0,
    skipped: coverage?.skipped ?? 0,
    errors: coverage?.errors ?? 0,
  };
};

const buildLane = ({ input, stream, total, stalled }: BuildLaneArgs): ToolLane => {
  const coverage = input.perStream[stream];
  const counts = coverageOf(input, stream);
  const settled = settledForStream(coverage, total);
  const isStalled = stalled.has(stream) && hasPendingWork(input.gates?.[stream], settled, total);
  const status = laneStatusOf({
    ...counts,
    settled,
    total,
    stalled: isStalled,
    terminal: input.status !== "running",
  });
  const last = input.streamActivity?.[stream];
  const idle = idleOf({ last, sinceAt: input.sinceAt, now: input.now, stalled: isStalled });
  return {
    ...errorInfoOf(input, stream, counts.errors),
    stream,
    status,
    glyph: glyphOf(status),
    word: wordOf(status, counts.errors),
    ...counts,
    settled,
    total,
    remaining: Math.max(0, total - settled),
    ...(last === undefined ? {} : { lastActivity: last }),
    ...(idle === undefined ? {} : { idleMinutes: idle }),
  };
};

const isProblemLane = (lane: ToolLane): boolean =>
  lane.status === "stalled" ||
  lane.status === "failed" ||
  lane.status === STOPPED_SHORT ||
  lane.status === DONE_WITH_ERRORS;

/** Old skip rows may still be present while the retry owns those files.
 * Remove only the overlap, preserving ordinary detector skips and errors. */
const settledCoverage = (input: ToolsInput, total: number): ApiScanDetail["coverage"] => {
  if (input.gates === undefined) return input.perStream;
  return Object.fromEntries(
    Object.entries(input.perStream).map(([stream, counts]) => {
      const gate = input.gates?.[stream];
      if (gate === undefined || counts.skipped === 0) return [stream, counts];
      const pending = Math.max(0, gate.pendingFiles - gate.errors);
      const room = Math.max(0, total - pending - counts.checked - counts.errors);
      return [stream, { ...counts, skipped: Math.min(room, counts.skipped) }];
    }),
  );
};

/** Lanes plus the overall settled counters for the Tools panel. */
export const summarizeTools = (source: ToolsInput): ToolsSummary => {
  const total = laneTotal(source);
  const input = { ...source, perStream: settledCoverage(source, total) };
  const names = orderGateStreams(input.perStream, input.selected);
  const stalled = new Set(
    stalledStreams({
      streamActivity: input.streamActivity,
      now: input.now,
      status: input.status,
      streams: names,
      sinceAt: input.sinceAt,
    }),
  );
  const lanes = names.map((stream) => buildLane({ input, stream, total, stalled }));
  const byStream = new Map(lanes.map((lane) => [lane.stream, lane]));
  return {
    lanes,
    perStream: input.perStream,
    settled: settledOverall(input.perStream, total),
    total,
    checkedByAll: input.checkedByAll,
    hasStalledOrFailed: lanes.some(isProblemLane),
    lane: (stream: string) => byStream.get(stream),
  };
};

/** Baseline for stall aging: first `scan`-phase event, else scan start. */
export const scanSinceAt = (
  phases: readonly { readonly name: string; readonly at: number }[],
  startedAt: number,
): number => phases.find((phase) => phase.name === "scan")?.at ?? startedAt;
