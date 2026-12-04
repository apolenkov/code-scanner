import type { DetectorId, OssTool, StoredDetectorResult } from "@codescan/core";
import { isOssTool, OSS_TOOLS, streamKeyOf } from "@codescan/core";
import type {
  HistoryStore,
  ScanRecord,
  ScanRequestSnapshot,
  ScanRunRecord,
} from "@codescan/history";

import type { RequestFingerprint } from "./request-fingerprint.js";
import { UiApiError } from "./ui-api.js";
import type { StartScanRequest } from "./ui-dto.js";
import { isOssStreamKey } from "./ui-dto.js";
import {
  assertNoRemovedFeatures,
  assertResumeFingerprint,
  incompatibleResume,
} from "./ui-resume-fingerprint.js";
import { mismatch } from "./ui-stream-retry.js";

export { assertResumeFingerprint, incompatibleResume };

const RESUME_MISMATCH = "resume-mismatch";
const REQUEST_UNAVAILABLE = "request-unavailable";
const REVEAL_SCAN = "reveal-scan";
const JUDGE_DEFERRED = "judge-deferred";

/** Persisted ossTools is a plain string list — every entry must be a
 * real OssTool or the saved request is corrupt. Filtering a bogus entry
 * would silently change the stream key, so the whole value is rejected
 * instead (request-unavailable). */
export const ossToolsOf = (
  value: readonly string[] | undefined,
): readonly OssTool[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const checked = value.filter(isOssTool);
  if (checked.length !== value.length) {
    throw mismatch(REQUEST_UNAVAILABLE);
  }
  return checked;
};

export const streamDetectorFingerprint = (
  fingerprint: RequestFingerprint,
  detectorId: string,
): string => {
  const detector = fingerprint.detectors.find((value) =>
    value.startsWith(`${detectorId}@`),
  );
  if (detector === undefined) {
    throw new UiApiError(RESUME_MISMATCH, "requested detector is unavailable", {
      reason: "detector-unavailable",
    });
  }
  return detector;
};

export interface ScanSelection {
  readonly existing: ScanRecord | undefined;
  readonly streams: readonly string[];
  readonly ossTools: readonly OssTool[] | undefined;
}

const existingScan = (
  request: StartScanRequest,
  store: HistoryStore,
): ScanRecord | undefined => {
  const existing =
    request.resumeFrom === undefined
      ? undefined
      : store.getScan(request.resumeFrom);
  if (request.resumeFrom !== undefined && existing === undefined) {
    throw new UiApiError("not-found", "scan to resume was not found");
  }
  return existing;
};

export const selectScanInputs = (
  request: StartScanRequest,
  store: HistoryStore,
): ScanSelection => {
  const existing = existingScan(request, store);
  const savedRequest = existing?.request;
  if (savedRequest?.judge === "jev") {
    throw new UiApiError(
      JUDGE_DEFERRED,
      "historical Jev-judged scans cannot be resumed in this build",
      { reason: JUDGE_DEFERRED },
    );
  }
  assertNoRemovedFeatures(savedRequest);
  if (existing !== undefined && savedRequest === undefined) {
    throw new UiApiError(
      "resume-mismatch",
      "saved scan inputs are unavailable",
      {
        reason: REQUEST_UNAVAILABLE,
      },
    );
  }
  if (
    existing?.reveal === true ||
    (request.reveal === true && existing !== undefined)
  ) {
    throw new UiApiError(REVEAL_SCAN, "reveal scans cannot be resumed", {
      reason: REVEAL_SCAN,
    });
  }
  return {
    existing,
    streams: savedRequest?.streams ?? request.streams,
    ossTools: ossToolsOf(savedRequest?.ossTools) ?? request.ossTools,
  };
};

export const readTrackedManifestForScan = (
  scanId: string,
  store: HistoryStore,
  read?: (
    id: string,
  ) => readonly { readonly path: string; readonly mode: number }[] | undefined,
): readonly { readonly path: string; readonly mode: number }[] => {
  const manifest = read === undefined ? store.manifest(scanId) : read(scanId);
  if (manifest === undefined) {
    throw new UiApiError(
      "invalid-request",
      "the original tracked-file set is unavailable; add-stream cannot run safely",
      { reason: "original-file-set-unavailable" },
    );
  }
  return manifest;
};

/** The stored per-stream results of the scan being resumed — findings
 * included, so a resumed stream reports its historical findings instead
 * of a bare clean row. Key presence is the resume signal; `findings: []`
 * is checked-and-clean evidence. */
export const storedResultsForScan = (
  existing: ScanRecord | undefined,
  current: RequestFingerprint,
  store: HistoryStore,
): ReadonlyMap<string, StoredDetectorResult> => {
  if (existing === undefined || incompatibleResume(existing, current)) {
    return new Map();
  }
  const request = assertResumeFingerprint(existing, current);
  const streamKeys = request.streams.map((detectorId) => ({
    detectorId,
    streamKey: streamKeyOf(detectorId, ossToolsOf(request.ossTools)),
  }));
  const merged = new Map<string, StoredDetectorResult>();
  for (const { detectorId, streamKey } of streamKeys) {
    for (const [key, result] of store.storedResultsForStream(
      existing.id,
      streamKey,
      {
        inputFp: existing.configHash,
        detectorFp: streamDetectorFingerprint(current, detectorId),
      },
    )) {
      merged.set(key, result);
    }
  }
  return merged;
};

const requestedStreamKeys = (
  request: ScanRequestSnapshot | undefined,
): readonly string[] =>
  (request?.streams ?? []).map((stream) =>
    streamKeyOf(stream, ossToolsOf(request?.ossTools)),
  );

const coveredKeys = (
  scan: ScanRecord,
  runs: readonly ScanRunRecord[],
): ReadonlySet<string> =>
  new Set([
    ...requestedStreamKeys(scan.request),
    ...runs.flatMap((run) =>
      run.kind === "stream" &&
      run.status === "completed" &&
      run.streamKey !== undefined
        ? [run.streamKey]
        : [],
    ),
  ]);

export const coveredByScan = (
  scan: ScanRecord,
  runs: readonly ScanRunRecord[],
  detectorId: DetectorId,
  ossTools?: readonly OssTool[],
): boolean => {
  const covered = coveredKeys(scan, runs);
  const requested = streamKeyOf(detectorId, ossTools);
  if (requested === "oss") {
    return (
      covered.has("oss") ||
      OSS_TOOLS.every((tool) => covered.has(`oss:${tool}`))
    );
  }
  // An `oss:<tools>` subset key is covered by a full `oss` run or by the
  // same subset — checked through the shared stream-key gate.
  if (isOssStreamKey(requested)) {
    return covered.has("oss") || covered.has(requested);
  }
  return covered.has(requested);
};

/** Stream keys of the scan's skipped streams (v10 ledger) — resume keys
 * under these suffixes must not feed a new run, or a skipped stream
 * would resume as checked. */
export const skippedStreamKeys = (
  scan: ScanRecord | undefined,
  ossTools?: readonly OssTool[],
): ReadonlySet<string> =>
  new Set(
    (scan?.streamState?.skipped ?? []).map((stream) =>
      streamKeyOf(stream, ossTools),
    ),
  );

const resumeStreamKey = (resumeKey: string): string =>
  resumeKey.slice(resumeKey.lastIndexOf("|") + 1);

/** Drops stored results of skipped streams from a resume map — the
 * dispatch short-circuits them to `skipped` instead. */
export const withoutSkippedResults = (
  completed: ReadonlyMap<string, StoredDetectorResult>,
  skipped: ReadonlySet<string>,
): ReadonlyMap<string, StoredDetectorResult> => {
  if (skipped.size === 0) return completed;
  const kept = new Map<string, StoredDetectorResult>();
  for (const [key, result] of completed) {
    if (!skipped.has(resumeStreamKey(key))) kept.set(key, result);
  }
  return kept;
};

/** True when the stream still owns unfinished groups: a row with
 * `error`, a row missing the stream, or `skipped` when the stream is in
 * the v10 skipped ledger. Routine `skipped` (binaries, caps) is not a
 * tail. Undispatched manifest files count as tails in every scan state. */
export const hasStreamTails = (
  store: Pick<HistoryStore, "files" | "getScan" | "manifest">,
  scanId: string,
  stream: DetectorId,
): boolean => {
  const record = store.getScan(scanId);
  const skipped = record?.streamState?.skipped ?? [];
  const ledgered = skipped.includes(stream);
  const rows = store.files(scanId);
  if (rows.length === 0) {
    return (
      record?.status === "running" || (store.manifest(scanId)?.length ?? 0) > 0
    );
  }
  const tails = rows.some((row) => {
    const status = row.streams.get(stream);
    if (status === undefined) return true;
    if (status === "error") return true;
    if (status === "skipped") return ledgered;
    return false;
  });
  if (tails) return true;
  const represented = new Set(rows.map((row) => row.path));
  return (
    store.manifest(scanId)?.some((entry) => !represented.has(entry.path)) ??
    false
  );
};
