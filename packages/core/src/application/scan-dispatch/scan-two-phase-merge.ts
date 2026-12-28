import type { PiSelectionReason, TokenUsage } from "../ports/detector.port.js";
import type { GroupScan, StreamStatus } from "../scan-result/scan-types.js";
import { compareStrings } from "../shared/compare.js";

export const PI_STREAM_ID = "pi";

export interface PiGroupSelection {
  readonly group: GroupScan["group"];
  readonly eligible: boolean;
  /** Eligible and inside the `piMaxFiles` execution cap. */
  readonly dispatch: boolean;
  /** Recorded selection reason — present whenever the group entered Pi's
   * selection domain: dispatched, capped by `piMaxFiles`, or cut by a stop.
   * Spec scan-orchestration-pi counts `selected` by this field. */
  readonly selectionReason?: PiSelectionReason;
}

const mergePiReviews = (firstPass: GroupScan, piScan: GroupScan): GroupScan["findings"] => {
  const reviewsByFinding = Map.groupBy(piScan.piReviews ?? [], (review) => review.findingId);
  return firstPass.findings.map((finding) => {
    const reviews = reviewsByFinding.get(finding.id);
    if (reviews === undefined) return finding;
    const mergedReviews = new Map(
      [...(finding.piReviews ?? []), ...reviews].map((review) => [review.sourceId, review]),
    );
    return {
      ...finding,
      piReviews: [...mergedReviews.values()].toSorted((a, b) =>
        compareStrings(a.sourceId, b.sourceId),
      ),
    };
  });
};

const mergeUsage = (previous: TokenUsage | undefined, usage: TokenUsage): TokenUsage => ({
  input: (previous?.input ?? 0) + usage.input,
  output: (previous?.output ?? 0) + usage.output,
  attempts: (previous?.attempts ?? 0) + (usage.attempts ?? 1),
});

const mergedUsage = (firstPass: GroupScan, piScan: GroupScan): GroupScan["usageByDetector"] => {
  const updatedLeft = [...firstPass.usageByDetector].map(([detector, usage]) => {
    const added = piScan.usageByDetector.get(detector);
    return [detector, added === undefined ? usage : mergeUsage(usage, added)] as const;
  });
  const addedRight = [...piScan.usageByDetector]
    .filter(([detector]) => !firstPass.usageByDetector.has(detector))
    .map(([detector, usage]) => [detector, mergeUsage(undefined, usage)] as const);
  return new Map([...updatedLeft, ...addedRight]);
};

const trackStatusFrom = (status: StreamStatus | undefined): NonNullable<GroupScan["piStatus"]> => {
  if (status === "checked") return "checked";
  if (status === "error") return "error";
  return "technical-skip";
};

const trackReasonFrom = (
  status: StreamStatus | undefined,
  invalidReviews: boolean,
): NonNullable<GroupScan["piReason"]> => {
  if (status === "checked") return "full-mode";
  if (status === "error") return invalidReviews ? "invalid-review-set" : "pi-error";
  return "detector-skip";
};

const piStatusAndReason = (
  piScan: GroupScan,
): {
  readonly status: NonNullable<GroupScan["piStatus"]>;
  readonly reason: NonNullable<GroupScan["piReason"]>;
} => {
  const piStatus = piScan.perStream.get(PI_STREAM_ID);
  const invalidReviews = piScan.diagnostics.some(
    (diagnostic) => diagnostic.code === "pi-review-invalid",
  );
  return {
    status: trackStatusFrom(piStatus),
    reason: trackReasonFrom(piStatus, invalidReviews),
  };
};

const piInterrupted = (first: GroupScan, interrupted: boolean) =>
  interrupted ? { interruptedStreams: [...(first.interruptedStreams ?? []), PI_STREAM_ID] } : {};

const mergedDurations = (firstPass: GroupScan, piScan: GroupScan) => {
  const detectorCallMs = new Map([
    ...(firstPass.detectorCallMs ?? []),
    ...(piScan.detectorCallMs ?? []),
  ]);
  return detectorCallMs.size === 0 ? {} : { detectorCallMs };
};

export const mergePiScan = (
  firstPass: GroupScan,
  piScan: GroupScan,
  selection: PiGroupSelection,
): GroupScan => {
  const { status, reason } = piStatusAndReason(piScan);
  return {
    ...firstPass,
    findings: [...mergePiReviews(firstPass, piScan), ...piScan.findings],
    errorCode: firstPass.errorCode ?? piScan.errorCode,
    diagnostics: [...firstPass.diagnostics, ...piScan.diagnostics],
    usageByDetector: mergedUsage(firstPass, piScan),
    ...mergedDurations(firstPass, piScan),
    piCalled: firstPass.piCalled || piScan.piCalled,
    ...piInterrupted(firstPass, piScan.interruptedStreams?.includes(PI_STREAM_ID) === true),
    ...(piScan.piReviews === undefined ? {} : { piReviews: piScan.piReviews }),
    ...(piScan.piReviewProvenance === undefined
      ? {}
      : { piReviewProvenance: piScan.piReviewProvenance }),
    perStream: new Map([...firstPass.perStream, ...piScan.perStream]),
    piStatus: status,
    piReason: reason,
    ...(selection.selectionReason === undefined
      ? {}
      : { piSelectionReason: selection.selectionReason }),
  };
};

const technicalSkip = (
  scan: GroupScan,
  selection: PiGroupSelection,
  reason: NonNullable<GroupScan["piReason"]>,
): GroupScan => ({
  ...scan,
  piStatus: "technical-skip",
  piReason: reason,
  ...piInterrupted(scan, reason === "scan-stopped"),
  // The reason marks membership in Pi's selection domain, not dispatch: a
  // group capped by `piMaxFiles` or cut by a stop keeps it, or
  // `selected = checked + errors + technicalSkipped` and
  // `eligible = selected + notSelected` break for that group (spec
  // scan-orchestration-pi: pi coverage).
  ...(selection.selectionReason === undefined
    ? {}
    : { piSelectionReason: selection.selectionReason }),
});

/** Why Pi never scanned a group: a read-phase exclusion, the piMaxFiles cap
 * or a stop. */
const skipReason = (selection: PiGroupSelection): NonNullable<GroupScan["piReason"]> => {
  if (!selection.eligible) return "file-excluded";
  if (!selection.dispatch) return "pi-file-cap";
  return "scan-stopped";
};

export const mergeSelections = (
  firstPass: readonly GroupScan[],
  selections: readonly PiGroupSelection[],
  piScans: readonly GroupScan[],
): GroupScan[] => {
  const piByPath = new Map(piScans.map((scan) => [scan.group.canonical.path, scan] as const));
  const selectionByPath = new Map(
    selections.map((selection) => [selection.group.canonical.path, selection] as const),
  );
  return firstPass.map((scan) => {
    const selection = selectionByPath.get(scan.group.canonical.path);
    if (selection === undefined) return scan;
    const piScan = piByPath.get(scan.group.canonical.path);
    if (piScan !== undefined) return mergePiScan(scan, piScan, selection);
    return technicalSkip(scan, selection, skipReason(selection));
  });
};
