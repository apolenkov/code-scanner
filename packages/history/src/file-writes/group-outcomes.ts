import {
  type GroupCompleted,
  isOssTool,
  OSS_TOOLS,
  type OssTool,
  reportedStatus,
} from "@codescan/core";

import type { GroupStreamStatus, HistoryFileRow, ScanRecord } from "../history-store.js";
import { piStreamStatusOf, preservesPiError } from "./pi-file-state.js";

type Marks = ReadonlyMap<string, GroupStreamStatus>;

export const runTools = (scan: ScanRecord, key: string | undefined): readonly OssTool[] => {
  if (key === undefined) return scan.request?.ossTools?.filter(isOssTool) ?? OSS_TOOLS;
  if (key === "oss") return OSS_TOOLS;
  return OSS_TOOLS.filter((tool) => key === `oss:${tool}`);
};

const combine = (states: readonly GroupStreamStatus[]): GroupStreamStatus => {
  if (states.includes("error")) return "error";
  return states.includes("skipped") ? "skipped" : "checked";
};

const outcome = (
  prior: GroupStreamStatus | undefined,
  mark: GroupStreamStatus,
  interrupted: boolean,
) => (interrupted && mark === "skipped" && prior === "error" ? prior : mark);

// A row of an earlier version names no tools. Its error cannot be pinned on
// one tool by an interruption. Its checked coverage is proved by resume keys: a
// map with only the added tool would turn the others into unchecked ones.
const staysUnattributed = (
  prior: GroupStreamStatus | undefined,
  mark: GroupStreamStatus,
  { group, tools }: { readonly group: GroupCompleted; readonly tools: readonly OssTool[] },
) => {
  if (outcome(prior, mark, group.interruptedStreams?.includes("oss") === true) !== mark)
    return true;
  return prior === "checked" && mark === "checked" && tools.length < OSS_TOOLS.length;
};

const legacyMarks = (row: HistoryFileRow | undefined, sibling: OssTool | undefined) =>
  row?.streams.get("oss") === "checked" && sibling !== undefined
    ? [[sibling, "checked"] as const]
    : [];

const toolMarks = ({ prior, tools, checkedSibling }: GroupMarks, group: GroupCompleted) => {
  const same = prior?.sha256 === group.sha256 ? prior : undefined;
  const old = same?.ossStates;
  const mark = group.scan.perStream.get("oss");
  if (mark === undefined) return old;
  if (tools.length === 0) return undefined;
  const status = reportedStatus(group.scan.group, mark);
  if (old === undefined && staysUnattributed(same?.streams.get("oss"), status, { group, tools })) {
    return undefined;
  }
  const updates = tools.map(
    (tool) =>
      [
        tool,
        outcome(old?.get(tool), status, group.interruptedStreams?.includes("oss") === true),
      ] as const,
  );
  return new Map([...(old ?? legacyMarks(same, checkedSibling)), ...updates]);
};

interface GroupMarks {
  readonly checkedSibling: OssTool | undefined;
  readonly prior: HistoryFileRow | undefined;
  readonly streams: Marks;
  readonly tools: readonly OssTool[];
}

/** Merge only the selected tools. An unrelated emission cannot clear an
 * error, and a changed content hash cannot inherit evidence. */
export const groupOutcomes = (
  base: GroupMarks,
  group: GroupCompleted,
): { readonly streams: Marks; readonly ossStates: HistoryFileRow["ossStates"] } => {
  const pi = piStreamStatusOf(group);
  const entries = [...group.scan.perStream];
  if (pi !== undefined) entries.push(["pi", pi]);
  const updates = entries.map(([id, raw]) => {
    const mark = reportedStatus(group.scan.group, raw);
    return [
      id,
      outcome(
        base.streams.get(id),
        mark,
        id === "pi" ? preservesPiError(group) : group.interruptedStreams?.includes(id) === true,
      ),
    ] as const;
  });
  const streams = new Map([...base.streams, ...updates]);
  const ossStates = toolMarks(base, group);
  return {
    streams:
      ossStates === undefined
        ? streams
        : new Map([...streams, ["oss", combine([...ossStates.values()])] as const]),
    ossStates,
  };
};
