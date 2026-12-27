// Interrupted additions appear in run history before they join the saved
// stream list. Finishing one must use the same mode as adding it again.
import type { ScanRecord, ScanRunRecord } from "@codescan/history";

import { type AddStreamMode, ossJobMode } from "../add-stream/add-stream-validate.js";
import type { AddStreamRequest } from "../contract/dto.js";
import { ossToolsOf } from "../resume/resume.js";
import { selectedStreams, unfinishedTools } from "./stopped-streams.js";

const retryTools = (scan: ScanRecord, runs: readonly ScanRunRecord[]) => {
  const unfinished = unfinishedTools(runs, false, scan.request);
  if (unfinished.length > 0 || scan.streamState?.skipped.includes("oss") !== true)
    return unfinished;
  return ossToolsOf(scan.request?.ossTools) ?? [];
};

export const retryPlan = (
  scan: ScanRecord,
  runs: readonly ScanRunRecord[],
  request: AddStreamRequest,
): { readonly request: AddStreamRequest; readonly mode: AddStreamMode } => {
  const tools = request.detectorId === "oss" ? retryTools(scan, runs) : [];
  if (tools.length > 0) {
    const mode = ossJobMode(scan, tools, runs);
    return mode === "retry"
      ? { mode, request }
      : { mode: "finish-add", request: { ...request, ossTools: tools } };
  }
  const additions = selectedStreams({ ...scan, runs }).filter((id) => !scan.streams.includes(id));
  return {
    request,
    mode: additions.includes(request.detectorId) ? "finish-add" : "retry",
  };
};
