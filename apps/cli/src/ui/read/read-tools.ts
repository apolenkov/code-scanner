// OSS writes one stream mark. Split runs need both a finished run and
// a matching per-file result before either subtool can claim success.
import { isOssTool, OSS_TOOLS, type OssTool, parseContentResumeKey } from "@codescan/core";
import type { HistoryFileRow, ScanRecord, ScanRunRecord } from "@codescan/history";

import type { ApiFileRow, UiReadStore } from "../contract/dto.js";
import { latestSelectionRun, unfinishedTools } from "../gates/stopped-streams.js";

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

type ToolStore = Pick<UiReadStore, "getScan" | "scanRuns" | "completedKeys">;
export const selectedOssTools = (store: ToolStore, scanId: string): ToolReader => {
  const scan = store.getScan(scanId);
  if (scan === undefined) return () => undefined;
  const runs = store.scanRuns(scanId);
  const original = requestedTools(scan);
  const selected = new Set([...original, ...runs.flatMap(runTools)]);
  const skipped = scan.streamState?.skipped.includes("oss") === true ? original : [];
  const waiting = new Set([...skipped, ...unfinishedTools(runs, false, scan.request)]);
  const keys = selected.size === 0 ? undefined : store.completedKeys?.(scanId);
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
  row: HistoryFileRow,
  selected?: readonly string[] | ToolReader,
): ApiFileRow => {
  const tools = typeof selected === "function" ? selected(row) : toolsForRow(row, selected);
  const file = fileWithCoverage(row, tools);
  return {
    path: row.path,
    sha256: row.sha256,
    verdict: file.verdict,
    ...optionalStreamFields(file),
    streams: Object.fromEntries(row.streams),
    ...optionalTools(tools),
    ...optionalPiFields(row),
  };
};

export const incompleteOss = (row: HistoryFileRow, tools: ToolStates | undefined): boolean =>
  row.streams.get("oss") === "checked" &&
  Object.values(tools ?? {}).some((state) => state !== "checked");

export const fileWithCoverage = <T extends HistoryFileRow>(
  row: T,
  tools: ToolStates | undefined,
): T =>
  row.verdict === "clean" && incompleteOss(row, tools)
    ? { ...row, verdict: "skipped" as const, skipReason: "detector-skip" as const }
    : row;
