// Interrupted stream-run retry: the saved fingerprints must match the newly
// built detector before the interrupted stream ledger is readable.

import type { StoredDetectorResult } from "@codescan/core";
import { PI_BATCH_VERSION_SUFFIX } from "@codescan/detectors";
import type { HistoryStore, ScanRecord } from "@codescan/history";
import type { ScanRunRecord } from "@codescan/history";

import { UiApiError } from "./ui-api.js";

const RESUME_MISMATCH = "resume-mismatch";

/** Default-on switches whose drift refusal names the opt-out flag. */
type MismatchOptOut = "pi-batch" | "pi-gate" | "pi-gate-off";

export const mismatch = (reason: string, optOut?: MismatchOptOut): UiApiError =>
  new UiApiError(
    RESUME_MISMATCH,
    optOut === "pi-batch"
      ? "scan inputs changed: this scan ran pi per-file and batch mode is now the default — it cannot be resumed; start a new scan (`code-scanner scan --no-pi-batch` selects the previous per-file mode and reuses its cache)"
      : optOut === "pi-gate"
        ? "scan inputs changed: this scan ran without the classifier gate and the gate is now on by default — it cannot be resumed; start a new scan (`code-scanner scan --no-pi-gate` keeps the gate off and reuses its cache)"
        : optOut === "pi-gate-off"
          ? "scan inputs changed: this scan ran with the classifier gate and the gate is off or configured differently now — it cannot be resumed; start a new scan (to resume, supply the same pinned --config to ui or scan)"
          : "scan inputs changed; start a new scan",
    { reason },
  );

/** A stored `pi@…` detector fingerprint retried as `pi@…+batch` is
 * exactly the default-on switch (ADR 0011), so the refusal is the
 * resume one — a new scan keeps the per-file identity with
 * `--no-pi-batch`. */
const isPiBatchDefaultJump = (previous: string, current: string): boolean =>
  previous.startsWith("pi@") &&
  !previous.endsWith(PI_BATCH_VERSION_SUFFIX) &&
  `${previous}${PI_BATCH_VERSION_SUFFIX}` === current;

interface StreamRunFingerprint {
  readonly streamKey: string;
  readonly detectorFp: string;
  readonly inputFp: string;
}

const INPUTS_DRIFT_MESSAGE =
  "stream inputs changed; its saved results cannot be resumed";
const DETECTOR_DRIFT_MESSAGE =
  "stream detector changed; its saved results cannot be resumed";
const DETECTOR_FINGERPRINT_REASON = "detector-fingerprint";

/** The latest stream-run is a retry candidate, including completed runs with error tails. Its keys are read only
 * when both of its original fingerprints match the newly built detector. */
/** @testOnly Direct stream retry mismatch check. */
export const assertStreamRetryFingerprint = (
  runs: readonly ScanRunRecord[],
  streamKey: string,
  current: StreamRunFingerprint,
): ScanRunRecord | undefined => {
  const previous = runs
    .filter((run) => run.kind === "stream" && run.streamKey === streamKey)
    .at(-1);
  if (previous === undefined) {
    return undefined;
  }
  if (previous.detectorFp === undefined || previous.inputFp === undefined) {
    throw mismatch("stream-fingerprint-unavailable");
  }
  if (previous.detectorFp !== current.detectorFp) {
    if (isPiBatchDefaultJump(previous.detectorFp, current.detectorFp)) {
      throw mismatch("detector-fingerprint", "pi-batch");
    }
    throw new UiApiError("detector-fp-mismatch", DETECTOR_DRIFT_MESSAGE, {
      reason: DETECTOR_FINGERPRINT_REASON,
    });
  }
  if (previous.inputFp !== current.inputFp) {
    throw new UiApiError("inputs-drift", INPUTS_DRIFT_MESSAGE, {
      reason: "input-fingerprint",
    });
  }
  return previous;
};

/** Reads an interrupted stream ledger only after both saved fingerprints
 * match the newly constructed stream — the read returns the findings the
 * ledger holds, so a retried stream restores results instead of bare
 * keys.
 * @testOnly Fingerprint-gate unit contour. */
export const storedResultsForStreamRetry = (
  runs: readonly ScanRunRecord[],
  streamKey: string,
  current: StreamRunFingerprint,
  readResults: (
    streamKey: string,
    fingerprint: { readonly detectorFp: string; readonly inputFp: string },
  ) => ReadonlyMap<string, StoredDetectorResult>,
): ReadonlyMap<string, StoredDetectorResult> => {
  const previous = assertStreamRetryFingerprint(runs, streamKey, current);
  return previous === undefined
    ? new Map()
    : readResults(streamKey, {
        detectorFp: current.detectorFp,
        inputFp: current.inputFp,
      });
};

/** Resume source for one stream run: maps a stream key and the current
 * fingerprints to the stored results an interrupted run (or, for tails,
 * the finished scan) left behind. */
export type CompletedFor = (
  streamKey: string,
  detectorFp: string,
  inputFp: string,
) => ReadonlyMap<string, StoredDetectorResult>;

/** Interrupted-run resume for a brand-new stream: empty when no
 * interrupted run of this stream exists. */
export const completedResultsForAdd =
  (
    store: Pick<HistoryStore, "storedResultsForStream">,
    scanId: string,
    runs: readonly ScanRunRecord[],
  ): CompletedFor =>
  (streamKey, detectorFp, inputFp) =>
    storedResultsForStreamRetry(
      runs,
      streamKey,
      { streamKey, detectorFp, inputFp },
      (key, fingerprint) =>
        store.storedResultsForStream(scanId, key, fingerprint),
    );

/** Tail-retry resume: the latest stream run owns its results, even when
 * every group failed; only without a stream run the fingerprint-fenced tail read replays only the
 * groups without a done-key. */
export const completedResultsForRetry = (
  store: Pick<HistoryStore, "storedResultsForStream">,
  scan: ScanRecord,
  savedDetectors: readonly string[],
  runs: readonly ScanRunRecord[],
): CompletedFor => {
  return (streamKey, detectorFp, inputFp) => {
    const previous = assertStreamRetryFingerprint(runs, streamKey, {
      streamKey,
      detectorFp,
      inputFp,
    });
    if (previous !== undefined) {
      return store.storedResultsForStream(scan.id, streamKey, {
        detectorFp,
        inputFp,
        baseInputFp: scan.configHash,
      });
    }
    return tailsResultsForRetry(
      store,
      scan,
      savedDetectors,
      streamKey,
      detectorFp,
    );
  };
};
/** Tail retry without an interrupted stream run (error tails of a
 * finished scan): the stream's detector version must be the saved one.
 * The inputs hash is NOT compared here — the retry input covers one
 * stream, so its hash can never equal the saved full-scan hash; input
 * equality is already proven by the base fingerprint check that runs
 * before any retry job. The ledger read uses the saved scan hash, which
 * is what the finished run attributed its keys to. */
const tailsResultsForRetry = (
  store: Pick<HistoryStore, "storedResultsForStream">,
  scan: ScanRecord,
  savedDetectors: readonly string[],
  streamKey: string,
  detectorFp: string,
): ReadonlyMap<string, StoredDetectorResult> => {
  if (!savedDetectors.includes(detectorFp)) {
    throw new UiApiError("detector-fp-mismatch", DETECTOR_DRIFT_MESSAGE, {
      reason: DETECTOR_FINGERPRINT_REASON,
    });
  }
  return store.storedResultsForStream(scan.id, streamKey, {
    detectorFp,
    inputFp: scan.configHash,
  });
};
