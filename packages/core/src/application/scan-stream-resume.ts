import type { DetectorId } from "../domain/finding-kind.js";
import type { Detector, StoredDetectorResult } from "./detector.port.js";
import { storedOutcome } from "./detector-outcome.js";
import { canReusePiResult } from "./pi-result-reuse.js";
import type { DetectorOutcome, StreamOutcome } from "./scan-aggregation.js";
import { resumeKey, streamKeyOf } from "./scan-progress.js";
import type { DedupeGroup, ScanConfig, ScanDeps } from "./scan-types.js";

/** Path-only groups reach `scansSkipped` detectors; Pi skips groups past `piMaxFiles`. */
export const streamSkipped = (
  group: DedupeGroup,
  detector: Detector,
  piEligible: ReadonlySet<string>,
): boolean =>
  group.skippedReason === undefined
    ? detector.id === "pi" && !piEligible.has(group.canonical.path)
    : detector.scansSkipped !== true;

/** A resume hit is evidence only when its stream key matches this run. */
export const streamResumed = (
  group: DedupeGroup,
  detector: Detector,
  config: ScanConfig,
  deps: ScanDeps,
): StoredDetectorResult | undefined => {
  if (group.skippedReason !== undefined) return undefined;
  if (detector.id === "pi" && !canReusePiResult(detector.piReviewProvenance)) {
    return undefined;
  }
  return deps.resume?.completed.get(
    resumeKey(
      group,
      streamKeyOf(detector.id, config.ossTools),
      detector.dependsOnPaths === true ? group.paths : undefined,
    ),
  );
};

export const readFailureOutcome = (code: string): DetectorOutcome => ({
  findings: [],
  diagnostics: [{ code, message: code }],
  usage: undefined,
  called: false,
  status: "error",
});

export const resumedOutcome = (
  resumed: StoredDetectorResult | undefined,
  detector: Detector,
  group: DedupeGroup,
): StreamOutcome | undefined =>
  resumed === undefined
    ? undefined
    : {
        detector,
        outcome: storedOutcome(resumed, group, detector),
        status: "checked",
      };

/** Does any runnable stream of the group need its text re-read? A stream
 * already resolved by a shared batch (`prescanned`) does not. */
export const groupNeedsContent = (
  group: DedupeGroup,
  detectors: readonly Detector[],
  piEligible: ReadonlySet<string>,
  config: ScanConfig,
  deps: ScanDeps,
  prescanned: ReadonlyMap<DetectorId, StreamOutcome> | undefined,
): boolean =>
  group.skippedReason === undefined &&
  deps.signal?.aborted !== true &&
  detectors.some(
    (detector) =>
      !streamSkipped(group, detector, piEligible) &&
      prescanned?.has(detector.id) !== true &&
      streamResumed(group, detector, config, deps) === undefined,
  );
