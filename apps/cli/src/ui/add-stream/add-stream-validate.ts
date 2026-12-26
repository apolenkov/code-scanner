// Stream-job request validation (add-stream and tail retry): the
// stored scan must be receivable, its saved inputs intact, and the
// requested stream either uncovered (add) or covered with tails or a
// skipped flag (retry).

import type { OssTool } from "@codescan/core";
import type { ScanRecord } from "@codescan/history";

import type { AddStreamRequest } from "../contract/dto.js";
import { waitingStreams } from "../gates/stopped-streams.js";
import { coveredByScan, hasStreamTails, ossToolsOf } from "../resume/resume.js";
import { assertNoRemovedFeatures } from "../resume/resume-fingerprint.js";
import type { UiRunManagerOptions } from "../run-manager/run-operations.js";
import { throwBusy, uiRunError } from "../run-manager/run-operations.js";

const RESUME_MISMATCH = "resume-mismatch";
const SAVED_INPUTS_UNAVAILABLE = "saved scan inputs are unavailable";

const INVALID_REQUEST = "invalid-request";

/** Add-stream mode: a brand-new stream, or a tail retry of an
 * already-covered one (skip/finish-skipped completion pass). */
export type AddStreamMode = "add" | "retry";

/** Only the original request has a scan ledger to resume. */
export const ossJobMode = (scan: ScanRecord, ossTools: readonly OssTool[]): AddStreamMode =>
  coveredByScan({ scan, runs: [], detectorId: "oss", ossTools }) ? "retry" : "add";

const RECEIVABLE_STATUSES = new Set(["completed", "stopped-manual", "stopped-deadline"]);

const receivableStatus = (scan: ScanRecord, mode: AddStreamMode): boolean => {
  if (mode === "retry" && scan.status === "failed") return true;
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

const assertAddStream = (
  scan: StreamRequestCheckInput["scan"],
  runs: StreamRequestCheckInput["runs"],
  request: AddStreamRequest,
): void => {
  if (coveredByScan({ scan, runs, detectorId: request.detectorId, ossTools: request.ossTools })) {
    throw uiRunError("stream-present", "the selected stream is already covered");
  }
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
      ossTools: ossToolsOf(scan.request?.ossTools),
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
  if (input.mode === "add") {
    assertAddStream(input.scan, input.runs, input.request);
    return;
  }
  assertRetryStream(input);
};
