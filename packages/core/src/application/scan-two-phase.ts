import { compareStrings } from "./compare.js";
import type { Detector } from "./detector.port.js";
import type { DispatchScope } from "./scan-dispatch.js";
import { emitIfFresh, runGroups } from "./scan-dispatch.js";
import {
  type GateDecision,
  type GateRun,
  hasFirstStageFinding,
  runPiGate,
} from "./scan-pi-gate.js";
import {
  mergeSelections,
  PI_STREAM_ID,
  type PiGroupSelection,
} from "./scan-two-phase-merge.js";
import type { DedupeGroup, GroupScan, ScanConfig } from "./scan-types.js";

const emptyGroupScan = (group: DedupeGroup): GroupScan => ({
  group,
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map(),
});

/** Every Pi-eligible group is selected; `piMaxFiles` then caps dispatch in
 * canonical-path order. With a gate the groups whose score stays below the
 * threshold are filtered out instead of dispatched — reported as
 * `not-selected` with reason `pi-not-selected`, which keeps them out of
 * `selected` and out of the Pi call plan. */
/** Classification of one group inside one run: excluded before Pi,
 * filtered by the gate, forced by a first-stage finding, or simply passed. */
interface GateCandidate {
  readonly scan: GroupScan;
  readonly kind: "excluded" | "filtered" | "forced" | "passed";
}

const candidateOf = (
  scan: GroupScan,
  config: ScanConfig,
  decisions: ReadonlyMap<string, GateDecision>,
): GateCandidate => {
  if (
    !config.streams.includes("pi") ||
    scan.group.skippedReason !== undefined
  ) {
    return { scan, kind: "excluded" };
  }
  const gate = config.piGate;
  if (gate === undefined) return { scan, kind: "passed" };
  if (hasFirstStageFinding(scan)) return { scan, kind: "forced" };
  const decision = decisions.get(scan.group.canonical.path);
  return decision?.kind === "score" && decision.score < gate.threshold
    ? { scan, kind: "filtered" }
    : { scan, kind: "passed" };
};

const selectionOf = (
  candidate: GateCandidate,
  takesSlot: boolean,
): PiGroupSelection => {
  const { scan, kind } = candidate;
  if (kind === "excluded") {
    return { group: scan.group, eligible: false, dispatch: false };
  }
  if (kind === "filtered") {
    return {
      group: scan.group,
      eligible: true,
      dispatch: false,
      filteredByGate: true,
    };
  }
  return {
    group: scan.group,
    eligible: true,
    dispatch: takesSlot,
    selectionReason: kind === "forced" ? "agw-oss-finding" : "full-mode",
  };
};

/** Every Pi-eligible group is selected; `piMaxFiles` then caps dispatch in
 * canonical-path order. With a gate the groups below the threshold are
 * filtered out instead of dispatched — reported `not-selected` with reason
 * `pi-not-selected`, which keeps them out of `selected` and out of the call
 * plan — and a group with a first-stage finding is never filtered. */
const selectPiGroups = (
  scans: readonly GroupScan[],
  config: ScanConfig,
  decisions: ReadonlyMap<string, GateDecision>,
): readonly PiGroupSelection[] => {
  const candidates = scans
    .slice()
    .sort((left, right) =>
      compareStrings(left.group.canonical.path, right.group.canonical.path),
    )
    .map((scan) => candidateOf(scan, config, decisions));
  const cap = config.piMaxFiles ?? Number.MAX_SAFE_INTEGER;
  const capped = new Set(
    candidates
      .filter(
        (candidate) =>
          candidate.kind === "forced" || candidate.kind === "passed",
      )
      .slice(0, cap)
      .map((candidate) => candidate.scan.group.canonical.path),
  );
  return candidates.map((candidate) =>
    selectionOf(candidate, capped.has(candidate.scan.group.canonical.path)),
  );
};

const withoutPiCap = (config: ScanConfig): ScanConfig => {
  const uncapped = { ...config };
  delete uncapped.piMaxFiles;
  return uncapped;
};

const runFirstPhase = async (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
  detectors: readonly Detector[],
): Promise<GroupScan[]> =>
  detectors.length === 0
    ? groups.map(emptyGroupScan)
    : runGroups(groups, { ...scope, enabled: detectors });

const finishGroups = (
  firstPass: GroupScan[],
  firstPhaseDetectors: readonly Detector[],
  scope: DispatchScope,
): GroupScan[] => {
  if (firstPhaseDetectors.length === 0) {
    for (const scan of firstPass) {
      scope.tracker.complete(scan);
      emitIfFresh(scan.group, scan, scope);
    }
  }
  if (scope.hasSinkFailed()) throw scope.sinkFailure.error;
  return firstPass;
};

const runPiPhase = async (
  selected: readonly PiGroupSelection[],
  piDetector: Detector,
  scope: DispatchScope,
): Promise<GroupScan[]> =>
  selected.length === 0 || scope.stop.check() !== undefined
    ? []
    : runGroups(
        selected.map((selection) => selection.group),
        {
          ...scope,
          config: withoutPiCap(scope.config),
          enabled: [piDetector],
        },
        { persistCompleted: false },
      );

/** Why a group Pi never scanned is a technical skip or a gate decision:
 * a read-phase exclusion, the gate filter, the piMaxFiles cap or a stop. */

// A Pi-only first pass is a selection scaffold, not dispatched work.
// Once stopped, retain only groups admitted by the real Pi pass.
const completedFirstPass = (
  firstPass: GroupScan[],
  piScans: readonly GroupScan[],
  detectors: readonly Detector[],
  scope: DispatchScope,
): GroupScan[] => {
  if (detectors.length > 0 || scope.stop.check() === undefined)
    return firstPass;
  const admitted = new Set(piScans.map((scan) => scan.group.canonical.path));
  return firstPass.filter((scan) => admitted.has(scan.group.canonical.path));
};

export const runTwoPhaseGroups = async (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
): Promise<{ readonly scans: GroupScan[]; readonly gateRun?: GateRun }> => {
  const firstPhaseDetectors = scope.enabled.filter(
    (detector) => detector.id !== PI_STREAM_ID,
  );
  const firstPass = await runFirstPhase(groups, scope, firstPhaseDetectors);
  const piDetector = scope.enabled.find(
    (detector) => detector.id === PI_STREAM_ID,
  );
  if (piDetector === undefined) {
    return {
      scans: finishGroups(firstPass, firstPhaseDetectors, scope),
    };
  }
  const gateRun = await runPiGate(firstPass, scope);
  const decisions = gateRun?.decisions ?? new Map<string, GateDecision>();
  const selections = selectPiGroups(firstPass, scope.config, decisions);
  const selected = selections.filter((selection) => selection.dispatch);
  const piScans = await runPiPhase(selected, piDetector, scope);
  const processedFirstPass = completedFirstPass(
    firstPass,
    piScans,
    firstPhaseDetectors,
    scope,
  );
  const completed = mergeSelections(
    processedFirstPass,
    selections,
    piScans,
    decisions,
  );
  finishGroups(completed, [], scope);
  return {
    scans: completed,
    ...(gateRun === undefined ? {} : { gateRun }),
  };
};
