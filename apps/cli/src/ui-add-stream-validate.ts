// Stream-job request validation (add-stream and tail retry): the
// stored scan must be receivable, its saved inputs intact, and the
// requested stream either uncovered (add) or covered with tails or a
// skipped flag (retry).

import type { ScanRecord } from "@codescan/history";

import type { AddStreamRequest } from "./ui-dto.js";
import { coveredByScan, hasStreamTails } from "./ui-resume.js";
import { assertNoRemovedFeatures } from "./ui-resume-fingerprint.js";
import type { UiRunManagerOptions } from "./ui-run-operations.js";
import { throwBusy, uiRunError } from "./ui-run-operations.js";

const RESUME_MISMATCH = "resume-mismatch";
const SAVED_INPUTS_UNAVAILABLE = "saved scan inputs are unavailable";

const INVALID_REQUEST = "invalid-request";

/** Add-stream mode: a brand-new stream, or a tail retry of an
 * already-covered one (skip/finish-skipped dobivka). */
export type AddStreamMode = "add" | "retry";

const assertReceivable = (scan: ScanRecord, mode: AddStreamMode): void => {
  if (scan.status === "running") {
    throwBusy();
  }
  if (scan.reveal) {
    throw uiRunError(
      "reveal-scan",
      "reveal scans cannot receive more streams",
      "reveal-scan",
    );
  }
  if (mode === "retry" && scan.status === "failed") return;
  if (
    scan.status !== "completed" &&
    scan.status !== "stopped-manual" &&
    scan.status !== "stopped-deadline"
  ) {
    throw uiRunError(
      INVALID_REQUEST,
      "this scan cannot receive another stream",
      "scan-incomplete",
    );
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
    throw uiRunError(
      RESUME_MISMATCH,
      SAVED_INPUTS_UNAVAILABLE,
      "request-unavailable",
    );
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

export const requireSavedRequest = (
  scan: ScanRecord,
): NonNullable<ScanRecord["request"]> => {
  const savedRequest = scan.request;
  if (savedRequest === undefined) {
    throw uiRunError(
      RESUME_MISMATCH,
      SAVED_INPUTS_UNAVAILABLE,
      "request-unavailable",
    );
  }
  return savedRequest;
};

export const assertStreamRequest = (
  store: UiRunManagerOptions["store"],
  scanId: string,
  scan: ScanRecord,
  runs: ReturnType<UiRunManagerOptions["store"]["scanRuns"]>,
  request: AddStreamRequest,
  mode: AddStreamMode,
): void => {
  if (request.detectorId === "jev") {
    throw uiRunError("unknown-stream", "Jev is not a scan stream");
  }
  if (mode === "add") {
    if (coveredByScan(scan, runs, request.detectorId, request.ossTools)) {
      throw uiRunError(
        "stream-present",
        "the selected stream is already covered",
      );
    }
    return;
  }
  if (!coveredByScan(scan, runs, request.detectorId)) {
    throw uiRunError(
      INVALID_REQUEST,
      "the selected stream is not part of this scan",
    );
  }
  const skipped =
    scan.streamState?.skipped.includes(request.detectorId) ?? false;
  if (!skipped && !hasStreamTails(store, scanId, request.detectorId)) {
    throw uiRunError(
      INVALID_REQUEST,
      "the selected stream has no unfinished groups to retry",
    );
  }
};
