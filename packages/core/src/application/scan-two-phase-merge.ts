import { compareStrings } from "./compare.js";
import type { PiSelectionReason } from "./detector.port.js";
import type { GateDecision } from "./scan-pi-gate.js";
import { gateDiagnostic } from "./scan-pi-gate.js";
import type { GroupScan } from "./scan-types.js";

export const PI_STREAM_ID = "pi";

export interface PiGroupSelection {
  readonly group: GroupScan["group"];
  readonly eligible: boolean;
  /** Eligible and inside the `piMaxFiles` execution cap. */
  readonly dispatch: boolean;
  /** Recorded selection reason — present whenever the group entered Pi's
   * selection domain: dispatched, capped by `piMaxFiles`, or cut by a stop.
   * Spec scan-orchestration counts `selected` by this field. */
  readonly selectionReason?: PiSelectionReason;
  /** The classifier gate filtered the group out (spec
   * pi-classifier-gate): reported `not-selected` with reason
   * `pi-not-selected` and never dispatched. */
  readonly filteredByGate?: true;
}

const mergePiReviews = (
  firstPass: GroupScan,
  piScan: GroupScan,
): GroupScan["findings"] => {
  const reviewsByFinding = new Map<
    string,
    NonNullable<GroupScan["piReviews"]>
  >();
  for (const review of piScan.piReviews ?? []) {
    reviewsByFinding.set(review.findingId, [
      ...(reviewsByFinding.get(review.findingId) ?? []),
      review,
    ]);
  }
  return firstPass.findings.map((finding) => {
    const reviews = reviewsByFinding.get(finding.id);
    if (reviews === undefined) return finding;
    const mergedReviews = new Map(
      (finding.piReviews ?? []).map((review) => [review.sourceId, review]),
    );
    for (const review of reviews) mergedReviews.set(review.sourceId, review);
    return {
      ...finding,
      piReviews: [...mergedReviews.values()].sort((a, b) =>
        compareStrings(a.sourceId, b.sourceId),
      ),
    };
  });
};

const mergedUsage = (
  firstPass: GroupScan,
  piScan: GroupScan,
): GroupScan["usageByDetector"] => {
  const usageByDetector = new Map(firstPass.usageByDetector);
  for (const [detector, usage] of piScan.usageByDetector) {
    const previous = usageByDetector.get(detector);
    usageByDetector.set(detector, {
      input: (previous?.input ?? 0) + usage.input,
      output: (previous?.output ?? 0) + usage.output,
      attempts: (previous?.attempts ?? 0) + (usage.attempts ?? 1),
    });
  }
  return usageByDetector;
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
    status:
      piStatus === "checked"
        ? "checked"
        : piStatus === "error"
          ? "error"
          : "technical-skip",
    reason:
      piStatus === "checked"
        ? "full-mode"
        : piStatus === "error"
          ? invalidReviews
            ? "invalid-review-set"
            : "pi-error"
          : "detector-skip",
  };
};

const mergePiScan = (
  firstPass: GroupScan,
  piScan: GroupScan,
  selection: PiGroupSelection,
): GroupScan => {
  const { status, reason } = piStatusAndReason(piScan);
  const detectorCallMs = new Map([
    ...(firstPass.detectorCallMs ?? []),
    ...(piScan.detectorCallMs ?? []),
  ]);
  return {
    ...firstPass,
    findings: [...mergePiReviews(firstPass, piScan), ...piScan.findings],
    errorCode: firstPass.errorCode ?? piScan.errorCode,
    diagnostics: [...firstPass.diagnostics, ...piScan.diagnostics],
    usageByDetector: mergedUsage(firstPass, piScan),
    ...(detectorCallMs.size === 0 ? {} : { detectorCallMs }),
    piCalled: firstPass.piCalled || piScan.piCalled,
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

const piDecision = (
  scan: GroupScan,
  selection: PiGroupSelection,
  status: NonNullable<GroupScan["piStatus"]>,
  reason: NonNullable<GroupScan["piReason"]>,
): GroupScan => ({
  ...scan,
  piStatus: status,
  piReason: reason,
  // The reason marks membership in Pi's selection domain, not dispatch: a
  // group capped by `piMaxFiles` or cut by a stop keeps it, or
  // `selected = checked + errors + technicalSkipped` and
  // `eligible = selected + notSelected` break for that group (spec
  // scan-orchestration: pi coverage).
  ...(selection.selectionReason === undefined
    ? {}
    : { piSelectionReason: selection.selectionReason }),
});

const skipReason = (
  selection: PiGroupSelection,
): NonNullable<GroupScan["piReason"]> =>
  !selection.eligible
    ? "file-excluded"
    : selection.filteredByGate === true
      ? "pi-not-selected"
      : !selection.dispatch
        ? "pi-file-cap"
        : "scan-stopped";

const skipStatus = (
  selection: PiGroupSelection,
): NonNullable<GroupScan["piStatus"]> =>
  selection.filteredByGate === true ? "not-selected" : "technical-skip";

export const mergeSelections = (
  firstPass: readonly GroupScan[],
  selections: readonly PiGroupSelection[],
  piScans: readonly GroupScan[],
  decisions: ReadonlyMap<string, GateDecision>,
): GroupScan[] => {
  const piByPath = new Map(
    piScans.map((scan) => [scan.group.canonical.path, scan] as const),
  );
  const selectionByPath = new Map(
    selections.map(
      (selection) => [selection.group.canonical.path, selection] as const,
    ),
  );
  return firstPass.map((scan) => {
    const selection = selectionByPath.get(scan.group.canonical.path);
    if (selection === undefined) return scan;
    const piScan = piByPath.get(scan.group.canonical.path);
    const decision = decisions.get(scan.group.canonical.path);
    const diagnosed =
      decision?.kind === "failure"
        ? {
            ...scan,
            diagnostics: [
              ...scan.diagnostics,
              gateDiagnostic(scan.group.canonical.path, decision.code),
            ],
          }
        : scan;
    if (piScan !== undefined) return mergePiScan(diagnosed, piScan, selection);
    return piDecision(
      diagnosed,
      selection,
      skipStatus(selection),
      skipReason(selection),
    );
  });
};
