// Stream-job request validation (add-stream and tail retry): the
// stored scan must be receivable, its saved inputs intact, and the
// requested stream either uncovered (add) or covered with tails or a
// skipped flag (retry).

import { isOssTool, OSS_TOOLS, type OssTool } from "@codescan/core";
import type { ScanRecord, ScanRunRecord } from "@codescan/history";

import type { AddStreamRequest } from "../contract/dto.js";
import { unfinishedTools, waitingStreams } from "../gates/stopped-streams.js";
import { coveredByScan, hasStreamTails, ossToolsOf } from "../resume/resume.js";
import { assertNoRemovedFeatures } from "../resume/resume-fingerprint.js";
import type { UiRunManagerOptions } from "../run-manager/run-operations.js";
import { throwBusy, uiRunError } from "../run-manager/run-operations.js";

const RESUME_MISMATCH = "resume-mismatch";
const SAVED_INPUTS_UNAVAILABLE = "saved scan inputs are unavailable";

const INVALID_REQUEST = "invalid-request";

/** A new stream, a retry of a covered stream, or completion of an
 * interrupted addition that has a run but no original scan ledger. */
export type AddStreamMode = "add" | "retry" | "finish-add";

/** A previously added selection may also have a completed ledger. */
export const ossJobMode = (
  scan: ScanRecord,
  ossTools: readonly OssTool[],
  runs: readonly ScanRunRecord[] = [],
): AddStreamMode => (coveredByScan({ scan, runs, detectorId: "oss", ossTools }) ? "retry" : "add");

const RECEIVABLE_STATUSES = new Set(["completed", "stopped-manual", "stopped-deadline"]);

const receivableStatus = (scan: ScanRecord, mode: AddStreamMode): boolean => {
  if (mode !== "add" && scan.status === "failed") return true;
  return RECEIVABLE_STATUSES.has(scan.status);
};

const assertReceivable = (scan: ScanRecord, mode: AddStreamMode): void => {
  if (scan.status === "running") {
    throwBusy();
  }
  if (scan.reveal) {
    throw uiRunError("reveal-scan", "reveal scans cannot receive more streams", "reveal-scan");
  }
  if (!receivableStatus(scan, mode)) {
    throw uiRunError(INVALID_REQUEST, "this scan cannot receive another stream", "scan-incomplete");
  }
};

export const requireStoredScan = (
  store: UiRunManagerOptions["store"],
  scanId: string,
  mode: AddStreamMode,
): ScanRecord => {
  const scan = store.getScan(scanId);
  if (scan === undefined) throw uiRunError("not-found", "scan not found");
  assertReceivable(scan, mode);
  if (scan.request === undefined) {
    throw uiRunError(RESUME_MISMATCH, SAVED_INPUTS_UNAVAILABLE, "request-unavailable");
  }
  if (scan.request.judge === "jev") {
    throw uiRunError(
      "judge-deferred",
      "historical Jev-judged scans cannot receive another stream in this build",
      "judge-deferred",
    );
  }
  assertNoRemovedFeatures(scan.request);
  return scan;
};

export const requireSavedRequest = (scan: ScanRecord): NonNullable<ScanRecord["request"]> => {
  const savedRequest = scan.request;
  if (savedRequest === undefined) {
    throw uiRunError(RESUME_MISMATCH, SAVED_INPUTS_UNAVAILABLE, "request-unavailable");
  }
  return savedRequest;
};

export interface StreamRequestCheckInput {
  readonly store: UiRunManagerOptions["store"];
  readonly scanId: string;
  readonly scan: ScanRecord;
  readonly runs: ReturnType<UiRunManagerOptions["store"]["scanRuns"]>;
  readonly request: AddStreamRequest;
  readonly mode: AddStreamMode;
}

const assertAddStream = ({ scan, runs, request, store }: StreamRequestCheckInput): void => {
  if (!coveredByScan({ scan, runs, detectorId: request.detectorId, ossTools: request.ossTools }))
    return;
  const tool = request.ossTools?.[0];
  if (
    request.detectorId === "oss" &&
    request.ossTools?.length === 1 &&
    tool !== undefined &&
    store.consolidatedFiles(scan.id).some((row) => row.ossStates?.get(tool) === "error")
  )
    return;
  throw uiRunError("stream-present", "the selected stream is already covered");
};

const assertRetryStream = (input: StreamRequestCheckInput): void => {
  const { store, scanId, scan, runs, request } = input;
  if (request.ossTools !== undefined) {
    throw uiRunError(INVALID_REQUEST, "a retry must use the saved tool selection");
  }
  if (
    !coveredByScan({
      scan,
      runs,
      detectorId: request.detectorId,
      ossTools: request.detectorId === "oss" ? retrySelection(scan, runs, store) : undefined,
    })
  ) {
    throw uiRunError(INVALID_REQUEST, "the selected stream is not part of this scan");
  }
  const skipped = waitingStreams({
    request: scan.request,
    skipped: scan.streamState?.skipped ?? [],
    streams: [request.detectorId],
    runs,
    files: store.consolidatedFiles(scanId),
  }).includes(request.detectorId);
  if (!skipped && !hasStreamTails(store, scanId, request.detectorId)) {
    throw uiRunError(INVALID_REQUEST, "the selected stream has no unfinished groups to retry");
  }
};

export const assertStreamRequest = (input: StreamRequestCheckInput): void => {
  if (input.request.detectorId === "jev") {
    throw uiRunError("unknown-stream", "Jev is not a scan stream");
  }
  if (input.mode !== "retry") {
    assertAddStream(input);
    return;
  }
  assertRetryStream(input);
};

// An added subset has its own ledger, independent of the original request.
export const retrySelection = (
  scan: ScanRecord,
  runs: readonly ScanRunRecord[],
  store: StreamRequestCheckInput["store"],
): readonly OssTool[] | undefined => {
  const unfinished = unfinishedTools(runs, false, scan.request);
  if (unfinished.length > 0) return unfinished;
  if (scan.streamState?.skipped.includes("oss") === true) return ossToolsOf(scan.request?.ossTools);
  const files = store.consolidatedFiles(scan.id);
  const failed = OSS_TOOLS.filter((tool) =>
    files.some((row) => row.ossStates?.get(tool) === "error"),
  );
  if (failed.length > 0) return failed;
  if (scan.request?.streams.includes("oss") === true) return ossToolsOf(scan.request.ossTools);
  return lastAddedSelection(runs);
};
const lastAddedSelection = (runs: readonly ScanRunRecord[]) => {
  const last = runs.findLast(
    (run) =>
      run.status === "completed" &&
      (run.streamKey === "oss" || run.streamKey?.startsWith("oss:") === true),
  );
  const tool = last?.streamKey?.slice("oss:".length);
  return tool !== undefined && isOssTool(tool) ? [tool] : undefined;
};
