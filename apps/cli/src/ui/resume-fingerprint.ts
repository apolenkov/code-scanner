// Resume fingerprint checks: the strict gate and the incompatible-resume
// decision for requests that record the Pi snapshot (spec dashboard-history-resume).

import { REMOVED_STREAM_ID, sortedStrings } from "@codescan/core";
import { PI_BATCH_VERSION_SUFFIX } from "@codescan/detectors";
import type { ScanRecord, ScanRequestSnapshot } from "@codescan/history";

import type { RequestFingerprint } from "../request-fingerprint.js";
import { UiApiError } from "./api.js";
import { mismatch } from "./stream-retry.js";

const DETECTORS_MISMATCH = "detectors";
const REQUEST_UNAVAILABLE = "request-unavailable";
const REVEAL_SCAN = "reveal-scan";
const JUDGE_DEFERRED = "judge-deferred";
const TRIAGE_REMOVED = "triage-removed";
const LAYA_REMOVED = "laya-removed";

const sameValues = (
  left: readonly string[],
  right: readonly string[],
): boolean => {
  const a = sortedStrings(left);
  const b = sortedStrings(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
};

/** Scans from removed features (ADR 0009) stay readable but never resume
 * or receive another stream. */
export const assertNoRemovedFeatures = (
  request: ScanRequestSnapshot | undefined,
): void => {
  if (request?.piMode === "triage") {
    throw new UiApiError(
      TRIAGE_REMOVED,
      "scans in Pi triage mode cannot be resumed or receive another stream: the mode was removed (ADR 0009)",
      { reason: TRIAGE_REMOVED },
    );
  }
  if (request?.streams.includes(REMOVED_STREAM_ID)) {
    throw new UiApiError(
      LAYA_REMOVED,
      "scans that ran the laya stream cannot be resumed or receive another stream: the stream was removed (ADR 0009)",
      { reason: LAYA_REMOVED },
    );
  }
};

const usableRequest = (scan: ScanRecord): ScanRequestSnapshot => {
  if (scan.reveal) {
    throw new UiApiError(REVEAL_SCAN, "reveal scans cannot be resumed", {
      reason: REVEAL_SCAN,
    });
  }
  const request = scan.request;
  if (request?.judge === "jev") {
    throw new UiApiError(
      JUDGE_DEFERRED,
      "historical Jev-judged scans cannot be resumed in this build",
      { reason: JUDGE_DEFERRED },
    );
  }
  assertNoRemovedFeatures(request);
  if (request === undefined || request.detectors.length === 0) {
    throw mismatch(REQUEST_UNAVAILABLE);
  }
  return request;
};

const fingerprintMismatch = (
  scan: ScanRecord,
  request: ScanRequestSnapshot,
  current: RequestFingerprint,
): string | undefined => {
  if (scan.configHash !== current.configHash) return "config-hash";
  if (!sameValues(request.detectors, current.detectors)) {
    return DETECTORS_MISMATCH;
  }
  return undefined;
};

/** A request with a Pi snapshot whose only detector-list drift is the `+batch` suffix
 * on `pi` — the default-on switch (ADR 0011). Resuming or extending such
 * a scan under the new default would silently recompute its evidence in
 * the other mode, so the mismatch refuses with an opt-out hint instead of
 * rebasing like an ordinary Pi-knob drift. */
const batchDefaultJump = (
  request: ScanRequestSnapshot,
  current: RequestFingerprint,
): boolean =>
  request.piMode !== undefined &&
  request.detectors.some(
    (id) => id.startsWith("pi@") && !id.endsWith(PI_BATCH_VERSION_SUFFIX),
  ) &&
  sameValues(
    request.detectors.map((id) =>
      id.startsWith("pi@") && !id.endsWith(PI_BATCH_VERSION_SUFFIX)
        ? `${id}${PI_BATCH_VERSION_SUFFIX}`
        : id,
    ),
    current.detectors,
  );

/** The Pi knobs a resume can change: route/questions provenance,
 * detector versions and the Pi file cap. (`piMode` and `piTriageThreshold`
 * are fixed `full`/constant since ADR 0009; they stay in the array so the
 * stored hashes and snapshots compare as before.) */
const piKnobs = (request: ScanRequestSnapshot): string =>
  JSON.stringify([
    request.piMode,
    request.piTriageThreshold,
    request.piMaxFiles,
    request.piReviewProvenance,
    sortedStrings(request.detectors),
  ]);

/** True when a scan with a Pi snapshot (it records `piMode`) is resumed with
 * a changed Pi knob — questions, model or detector versions. Spec
 * dashboard-history-resume: the Pi selection is recomputed inside the same scan as
 * a versioned pass; stored results are not applied and old history rows
 * stay as written. (Laya and triage scans never get here: they are rejected
 * earlier, ADR 0009.) A hash mismatch the snapshots do not explain (an older
 * request epoch, changed inputs) keeps the hard reject. */
export const incompatibleResume = (
  scan: ScanRecord,
  current: RequestFingerprint,
): boolean => {
  const request = usableRequest(scan);
  return (
    !batchDefaultJump(request, current) &&
    request.piMode !== undefined &&
    fingerprintMismatch(scan, request, current) !== undefined &&
    piKnobs(request) !== piKnobs(current.request)
  );
};

export const assertResumeFingerprint = (
  scan: ScanRecord,
  current: RequestFingerprint,
): ScanRequestSnapshot => {
  const request = usableRequest(scan);
  const reason = fingerprintMismatch(scan, request, current);
  if (reason !== undefined) {
    throw mismatch(
      reason,
      batchDefaultJump(request, current) ? "pi-batch" : undefined,
    );
  }
  return request;
};
