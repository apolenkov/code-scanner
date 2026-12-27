// Current rows carry one mark per selected tool. For older histories only,
// reconstruct the available evidence from stream runs and resume keys.
import { isOssTool, OSS_TOOLS, type OssTool, parseContentResumeKey } from "@codescan/core";
import type {
  ConsolidatedFileRow,
  HistoryFileRow,
  ScanRecord,
  ScanRunRecord,
} from "@codescan/history";

import type { ApiFileRow, UiReadStore } from "../contract/dto.js";
import { latestSelectionRun, selectedStreams, unfinishedTools } from "../gates/stopped-streams.js";

type ToolStates = Readonly<Record<string, string>>;
type ToolReader = (row: HistoryFileRow) => ToolStates | undefined;

const toolsForRow = (
  row: HistoryFileRow,
  selected: readonly string[] = OSS_TOOLS,
): ToolStates | undefined => {
  const oss = row.streams.get("oss");
  if (oss === undefined) return undefined;
  return Object.fromEntries(selected.filter(isOssTool).map((tool) => [tool, oss]));
};

const runTools = (run: ScanRunRecord): readonly OssTool[] => {
  const key = run.streamKey;
  if (key === "oss") return OSS_TOOLS;
  if (key?.startsWith("oss:") !== true) return [];
  const tool = key.slice("oss:".length);
  return isOssTool(tool) ? [tool] : [];
};

const requestedTools = (scan: ScanRecord): readonly OssTool[] => {
  const streams = scan.request?.streams ?? scan.streams;
  if (!streams.includes("oss")) return [];
  return scan.request?.ossTools?.filter(isOssTool) ?? OSS_TOOLS;
};

const toolEvidence = (keys: ReadonlySet<string>) => {
  const content = Array.from(keys, parseContentResumeKey).filter((entry) => entry !== undefined);
  const byHash = Map.groupBy(content, (entry) => entry.sha256);
  return (row: HistoryFileRow, key: string) => {
    const matches = byHash.get(row.sha256) ?? [];
    return (
      matches.some(({ streamKey }) => streamKey === key) || keys.has(`path:${row.path}|${key}`)
    );
  };
};

interface Selection {
  readonly selected: ReadonlySet<OssTool>;
  readonly waiting: ReadonlySet<OssTool>;
  readonly whole: ReadonlySet<OssTool>;
  readonly proven: ReturnType<typeof toolEvidence>;
}

const evidenceStatus = (proven: boolean) => (proven ? "checked" : "unknown");
const wholeResult = (status: string | undefined, whole: boolean) =>
  status === "error" || (status === "checked" && whole);
const statusForTool = (row: HistoryFileRow, tool: OssTool, selection: Selection) => {
  const status = row.streams.get("oss");
  if (row.ossStates !== undefined) {
    const mark = row.ossStates.get(tool);
    if (mark === "skipped" && selection.waiting.has(tool)) return "waiting";
    return mark ?? "waiting";
  }
  if (status === undefined) return "waiting";
  return legacyStatus(row, tool, selection);
};

const legacyStatus = (row: HistoryFileRow, tool: OssTool, selection: Selection) => {
  const status = row.streams.get("oss");
  const whole = selection.proven(row, "oss");
  const confirmed = selection.whole.has(tool) && wholeResult(status, whole);
  if (!confirmed && selection.waiting.has(tool)) return "waiting";
  if (status === "checked") return evidenceStatus(whole || selection.proven(row, `oss:${tool}`));
  return status ?? "unknown";
};

const statesFor =
  (selection: Selection): ToolReader =>
  (row) => {
    if (selection.selected.size === 0) return undefined;
    return Object.fromEntries(
      Array.from(selection.selected, (tool) => [tool, statusForTool(row, tool, selection)]),
    );
  };

type ToolStore = Pick<UiReadStore, "consolidatedFiles" | "completedKeys">;

const selectedOssTools = (
  scan: ScanRecord,
  runs: readonly ScanRunRecord[],
  keys: ReadonlySet<string> | undefined,
): ToolReader => {
  const original = requestedTools(scan);
  const selected = new Set([...original, ...runs.flatMap(runTools)]);
  const skipped = scan.streamState?.skipped.includes("oss") === true ? original : [];
  const waiting = new Set([...skipped, ...unfinishedTools(runs, false, scan.request)]);
  const whole = new Set(
    [...waiting].filter(
      (tool) => latestSelectionRun(runs, `oss:${tool}`, scan.request)?.streamKey === "oss",
    ),
  );
  return statesFor({ selected, waiting, whole, proven: toolEvidence(keys ?? new Set()) });
};

const optionalStreamFields = (row: HistoryFileRow) => ({
  ...(row.skipReason === undefined ? {} : { skipReason: row.skipReason }),
  ...(row.errorCode === undefined ? {} : { errorCode: row.errorCode }),
});

const optionalPiFields = (row: HistoryFileRow) => ({
  ...(row.piStatus === undefined ? {} : { piStatus: row.piStatus }),
  ...(row.piReason === undefined ? {} : { piReason: row.piReason }),
  ...(row.piSelectionReason === undefined ? {} : { piSelectionReason: row.piSelectionReason }),
});

const optionalTools = (
  tools: Readonly<Record<string, string>> | undefined,
): { readonly tools: Readonly<Record<string, string>> } | Record<string, never> =>
  tools === undefined ? {} : { tools };

export const toApiFileRow = (
  row: HistoryFileRow & { readonly tools?: ToolStates | undefined },
  selected?: readonly string[],
): ApiFileRow => {
  const tools = "tools" in row ? row.tools : toolsForRow(row, selected);
  return {
    path: row.path,
    sha256: row.sha256,
    verdict: row.verdict,
    ...optionalStreamFields(row),
    streams: Object.fromEntries(row.streams),
    ...optionalTools(tools),
    ...optionalPiFields(row),
  };
};

const fileWithCoverage = <T extends HistoryFileRow>(
  row: T,
  tools: ToolStates | undefined,
  selected: readonly string[],
): T => {
  const partial =
    row.streams.get("oss") === "checked" &&
    Object.values(tools ?? {}).some((state) => state !== "checked");
  const missing = selected.some((id) => !row.streams.has(id));
  if (!partial && !missing) return row;
  const streams = partial ? new Map([...row.streams, ["oss", "skipped"] as const]) : row.streams;
  if (row.verdict !== "clean") return { ...row, streams };
  return { ...row, streams, verdict: "skipped", skipReason: "detector-skip" };
};

/** Use one snapshot for file verdicts, stream counters and retry gates.
 * Avoid loading the resume ledger for rows with explicit tool evidence. */
export const coveredFiles = (
  store: ToolStore,
  scan: ScanRecord,
  runs: readonly ScanRunRecord[],
): readonly (ConsolidatedFileRow & { readonly tools: ToolStates | undefined })[] => {
  const rows = store.consolidatedFiles(scan.id);
  const legacy = rows.some(
    (row) => row.ossStates === undefined && row.streams.get("oss") === "checked",
  );
  const read = selectedOssTools(scan, runs, legacy ? store.completedKeys?.(scan.id) : undefined);
  const selected = selectedStreams({ streams: scan.streams, runs });
  return rows.map((row) => {
    const tools = read(row);
    return { ...fileWithCoverage(row, tools, selected), tools };
  });
};
