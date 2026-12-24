import type { DetectorId } from "../../domain/finding/finding-kind.js";
import { storedOutcome } from "../detector-outcome/detector-outcome.js";
import { canReusePiResult } from "../pi/pi-result-reuse.js";
import type { Detector, StoredDetectorResult } from "../ports/detector.port.js";
import { resumeKey, streamKeyOf } from "../scan-progress/scan-progress.js";
import type { DetectorOutcome, StreamOutcome } from "../scan-result/scan-aggregation.js";
import type { DedupeGroup, ScanConfig, ScanDeps } from "../scan-result/scan-types.js";

/** Path-only groups reach `scansSkipped` detectors; Pi skips groups past `piMaxFiles`. */
export const streamSkipped = (
  group: DedupeGroup,
  detector: Detector,
  piEligible: ReadonlySet<string>,
): boolean =>
  group.skippedReason === undefined
    ? detector.id === "pi" && !piEligible.has(group.canonical.path)
    : detector.scansSkipped !== true;

export interface StreamResumedRequest {
  readonly group: DedupeGroup;
  readonly detector: Detector;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
}

/** A resume hit is evidence only when its stream key matches this run. */
export const streamResumed = (request: StreamResumedRequest): StoredDetectorResult | undefined => {
  const { group, detector, config, deps } = request;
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

export interface GroupNeedsContentRequest {
  readonly group: DedupeGroup;
  readonly detectors: readonly Detector[];
  readonly piEligible: ReadonlySet<string>;
  readonly config: ScanConfig;
  readonly deps: ScanDeps;
  readonly prescanned: ReadonlyMap<DetectorId, StreamOutcome> | undefined;
}

/** Does any runnable stream of the group need its text re-read? A stream
 * already resolved by a shared batch (`prescanned`) does not. */
export const groupNeedsContent = (request: GroupNeedsContentRequest): boolean => {
  const { group, detectors, piEligible, config, deps, prescanned } = request;
  return (
    group.skippedReason === undefined &&
    deps.signal?.aborted !== true &&
    detectors.some(
      (detector) =>
        !streamSkipped(group, detector, piEligible) &&
        prescanned?.has(detector.id) !== true &&
        streamResumed({ group, detector, config, deps }) === undefined,
    )
  );
};
