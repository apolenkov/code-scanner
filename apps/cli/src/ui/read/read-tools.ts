// Per oss-tool file states derived from stored rows: gitleaks runs
// once per repo, fio per file. No new history column — `streams.oss` +
// `errorCode` plus the scan's selected tools are enough.

import type { HistoryFileRow } from "@codescan/history";

import type { ApiFileRow, UiReadStore } from "../cache-warning/dto.js";

const FULL_OSS_TOOLS = ["gitleaks", "fio"] as const;

const isOssToolId = (tool: string): tool is (typeof FULL_OSS_TOOLS)[number] =>
  tool === "gitleaks" || tool === "fio";

/** Per-tool file state mirrors the oss stream: any engine error voids
 * the whole row (the detector drops the sibling output), so a per-tool
 * "checked" next to "error" would be a lie. The cause rides in
 * `errorCode`. */
const toolsForRow = (
  row: HistoryFileRow,
  selected?: readonly string[],
): Readonly<Record<string, string>> | undefined => {
  const oss = row.streams.get("oss");
  if (oss === undefined) return undefined;
  const picked = (selected ?? [...FULL_OSS_TOOLS]).filter(isOssToolId);
  if (picked.length === 0) return undefined;
  return Object.fromEntries(picked.map((tool) => [tool, oss] as const));
};

/** Selected oss tools for a scan: request subset plus completed
 * `oss:<tool>` stream runs; undefined means the historical full set. */
export const selectedOssTools = (
  store: UiReadStore,
  scanId: string,
): readonly string[] | undefined => {
  const record = store.getScan(scanId);
  const runs = store.scanRuns(scanId);
  const fromRuns = runs.flatMap((run) => {
    if (run.status !== "completed") return [];
    const key = run.streamKey;
    if (key === "oss") return [...FULL_OSS_TOOLS];
    if (typeof key !== "string" || !key.startsWith("oss:")) return [];
    const tool = key.slice("oss:".length);
    return isOssToolId(tool) ? [tool] : [];
  });
  const base = record?.request?.ossTools;
  if (base === undefined && fromRuns.length === 0) return undefined;
  return [...new Set([...(base ?? [...FULL_OSS_TOOLS]), ...fromRuns])].filter(isOssToolId);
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

export const toApiFileRow = (row: HistoryFileRow, selected?: readonly string[]): ApiFileRow => {
  const tools = toolsForRow(row, selected);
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
