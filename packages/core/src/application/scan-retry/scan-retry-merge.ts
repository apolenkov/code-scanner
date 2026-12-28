// Fold of one retry round into a group's running result. Split from
// scan-retry.ts to keep each module under the max-lines budget; pure
// functions over GroupScan data.

import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { TokenUsage } from "../ports/detector.port.js";
import type { GroupScan } from "../scan-result/scan-types.js";

const mergedUsage = (previous: TokenUsage | undefined, usage: TokenUsage): TokenUsage => ({
  input: (previous?.input ?? 0) + usage.input,
  output: (previous?.output ?? 0) + usage.output,
  attempts: (previous?.attempts ?? 0) + (usage.attempts ?? 1),
});

const sumUsage = (
  left: GroupScan["usageByDetector"],
  right: GroupScan["usageByDetector"],
): GroupScan["usageByDetector"] => {
  const updatedLeft = [...left].map(([id, usage]) => {
    const retry = right.get(id);
    return [id, retry === undefined ? usage : mergedUsage(usage, retry)] as const;
  });
  const addedRight = [...right]
    .filter(([id]) => !left.has(id))
    .map(([id, usage]) => [id, mergedUsage(undefined, usage)] as const);
  return new Map([...updatedLeft, ...addedRight]);
};

const sumDurations = (
  left: GroupScan["detectorCallMs"],
  right: GroupScan["detectorCallMs"],
): GroupScan["detectorCallMs"] => {
  if (left === undefined) return right;
  if (right === undefined) return left;
  const updatedLeft = [...left].map(([id, ms]) => [id, ms + (right.get(id) ?? 0)] as const);
  const addedRight = [...right]
    .filter(([id]) => !left.has(id))
    .map(([id, ms]) => [id, ms] as const);
  return new Map([...updatedLeft, ...addedRight]);
};

/** First error code across the merged per-stream statuses. */
const mergedErrorCode = (
  perStream: ReadonlyMap<DetectorId, string>,
  diagnostics: GroupScan["diagnostics"],
): string | undefined =>
  diagnostics.find((diagnostic) => perStream.get(diagnostic.detector) === "error")?.code;

/** Findings of an earlier attempt stay unless the retry checked their
 * stream: a retry that fails or is stopped proves nothing about them. */
const mergedFindings = (
  base: GroupScan,
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): GroupScan["findings"] => {
  const fresh = new Set(retry.findings.map((finding) => finding.id));
  const kept = base.findings.filter((finding) => {
    const producer = finding.detectors[0];
    const superseded =
      producer !== undefined &&
      retried.has(producer) &&
      retry.perStream.get(producer) === "checked";
    return !superseded && !fresh.has(finding.id);
  });
  return [...kept, ...retry.findings];
};

/** Retried streams whose new outcome counts. A retry that was stopped or
 * skipped never answers, so the stream keeps its earlier attempt. */
const answeredStreams = (
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): ReadonlySet<DetectorId> =>
  new Set([...retried].filter((id) => retry.perStream.get(id) !== "skipped"));

/** Fold one retry outcome into the group's running result: answered
 * streams take the new status and diagnostics, every other stream keeps
 * its own. */
interface MergedEmissions {
  readonly findings: GroupScan["findings"];
  readonly diagnostics: GroupScan["diagnostics"];
  readonly perStream: GroupScan["perStream"];
  readonly errorCode: GroupScan["errorCode"];
}

const mergeEmissions = (
  base: GroupScan,
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): MergedEmissions => {
  const answered = answeredStreams(retry, retried);
  const perStream = new Map([
    ...base.perStream,
    ...[...retry.perStream].filter(([id]) => answered.has(id)),
  ]);
  const findings = mergedFindings(base, retry, answered);
  const diagnostics = [
    ...base.diagnostics.filter((diagnostic) => !answered.has(diagnostic.detector)),
    ...retry.diagnostics.filter((diagnostic) => answered.has(diagnostic.detector)),
  ];
  return {
    findings,
    diagnostics,
    perStream,
    errorCode: mergedErrorCode(perStream, diagnostics),
  };
};

type PiMergeFields = Pick<
  GroupScan,
  "piReviews" | "piReviewProvenance" | "piStatus" | "piReason" | "piSelectionReason"
>;

const mergedPiFields = (base: GroupScan, retry: GroupScan): PiMergeFields => {
  const piReviews = retry.piReviews ?? base.piReviews;
  const piProvenance = retry.piReviewProvenance ?? base.piReviewProvenance;
  const piStatus = retry.piStatus ?? base.piStatus;
  const piReason = retry.piReason ?? base.piReason;
  const piSelection = retry.piSelectionReason ?? base.piSelectionReason;
  return {
    ...(piReviews === undefined ? {} : { piReviews }),
    ...(piProvenance === undefined ? {} : { piReviewProvenance: piProvenance }),
    ...(piStatus === undefined ? {} : { piStatus }),
    ...(piReason === undefined ? {} : { piReason }),
    ...(piSelection === undefined ? {} : { piSelectionReason: piSelection }),
  };
};

const interruptedFields = (
  base: GroupScan,
  retry: GroupScan,
  perStream: GroupScan["perStream"],
) => {
  const ids = [
    ...new Set([...(base.interruptedStreams ?? []), ...(retry.interruptedStreams ?? [])]),
  ].filter((id) => perStream.get(id) === "skipped");
  return ids.length === 0 ? {} : { interruptedStreams: ids };
};

export const mergeGroupScan = (
  base: GroupScan,
  retry: GroupScan,
  retried: ReadonlySet<DetectorId>,
): GroupScan => {
  const emissions = mergeEmissions(base, retry, retried);
  const durations = sumDurations(base.detectorCallMs, retry.detectorCallMs);
  return {
    group: base.group,
    ...emissions,
    usageByDetector: sumUsage(base.usageByDetector, retry.usageByDetector),
    ...(durations === undefined ? {} : { detectorCallMs: durations }),
    piCalled: base.piCalled || retry.piCalled,
    ...mergedPiFields(base, retry),
    ...interruptedFields(base, retry, emissions.perStream),
  };
};
