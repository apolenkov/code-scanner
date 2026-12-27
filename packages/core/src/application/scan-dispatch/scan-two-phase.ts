import type { Detector } from "../ports/detector.port.js";
import type { DedupeGroup, GroupScan, ScanConfig } from "../scan-result/scan-types.js";
import { compareStrings } from "../shared/compare.js";
import type { DispatchScope } from "./scan-dispatch.js";
import { emitIfFresh, runGroups } from "./scan-dispatch.js";
import {
  mergePiScan,
  mergeSelections,
  PI_STREAM_ID,
  type PiGroupSelection,
} from "./scan-two-phase-merge.js";

const emptyGroupScan = (group: DedupeGroup): GroupScan => ({
  group,
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map(),
});

const isPiEligible = (scan: GroupScan, config: ScanConfig): boolean =>
  config.streams.includes("pi") && scan.group.skippedReason === undefined;

/** Every Pi-eligible group is selected; `piMaxFiles` then caps dispatch in
 * canonical-path order. */
const selectPiGroups = (
  scans: readonly GroupScan[],
  config: ScanConfig,
): readonly PiGroupSelection[] => {
  const ordered = scans
    .slice()
    .sort((left, right) => compareStrings(left.group.canonical.path, right.group.canonical.path));
  const cap = config.piMaxFiles ?? Number.MAX_SAFE_INTEGER;
  const capped = new Set(
    ordered
      .filter((scan) => isPiEligible(scan, config))
      .slice(0, cap)
      .map((scan) => scan.group.canonical.path),
  );
  return ordered.map((scan): PiGroupSelection =>
    isPiEligible(scan, config)
      ? {
          group: scan.group,
          eligible: true,
          dispatch: capped.has(scan.group.canonical.path),
          selectionReason: "full-mode",
        }
      : { group: scan.group, eligible: false, dispatch: false },
  );
};

const withoutPiCap = (config: ScanConfig): ScanConfig => {
  const { piMaxFiles, ...uncapped } = config;
  return piMaxFiles === undefined ? config : uncapped;
};

const runFirstPhase = async (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
  detectors: readonly Detector[],
): Promise<GroupScan[]> =>
  detectors.length === 0
    ? groups.map(emptyGroupScan)
    : runGroups(groups, { ...scope, enabled: detectors }, (scan) => {
        emitIfFresh(scan.group, scan, scope);
      });

const finishGroups = (
  firstPass: GroupScan[],
  alreadyRecorded: ReadonlySet<string>,
  scope: DispatchScope,
): GroupScan[] => {
  firstPass.forEach((scan) => {
    if (alreadyRecorded.has(scan.group.canonical.path)) return;
    scope.tracker.complete(scan);
    emitIfFresh(scan.group, scan, scope);
  });
  if (scope.hasSinkFailed()) throw scope.sinkFailure.get();
  return firstPass;
};

const runPiPhase = async (
  {
    selected,
    firstPass,
  }: { readonly selected: readonly PiGroupSelection[]; readonly firstPass: readonly GroupScan[] },
  piDetector: Detector,
  scope: DispatchScope,
): Promise<GroupScan[]> => {
  if (selected.length === 0 || scope.stop.check() !== undefined) return [];
  const prior = new Map(firstPass.map((scan) => [scan.group.canonical.path, scan]));
  const choices = new Map(selected.map((choice) => [choice.group.canonical.path, choice]));
  return runGroups(
    selected.map((selection) => selection.group),
    { ...scope, config: withoutPiCap(scope.config), enabled: [piDetector] },
    (scan) => {
      const path = scan.group.canonical.path;
      const first = prior.get(path);
      const choice = choices.get(path);
      if (first === undefined || choice === undefined)
        throw new Error("Pi group has no first pass");
      emitIfFresh(scan.group, mergePiScan(first, scan, choice), scope);
    },
  );
};

// A Pi-only first pass is a selection scaffold, not dispatched work.
// Once stopped, retain groups admitted by the real Pi pass and read-phase
// exclusions, which Pi never receives but history still needs to record.
interface CompletedFirstPassRequest {
  readonly firstPass: GroupScan[];
  readonly piScans: readonly GroupScan[];
  readonly detectors: readonly Detector[];
  readonly scope: DispatchScope;
}

const completedFirstPass = (request: CompletedFirstPassRequest): GroupScan[] => {
  const { firstPass, piScans, detectors, scope } = request;
  if (detectors.length > 0 || scope.stop.check() === undefined) return firstPass;
  const admitted = new Set(piScans.map((scan) => scan.group.canonical.path));
  return firstPass.filter(
    (scan) => scan.group.skippedReason !== undefined || admitted.has(scan.group.canonical.path),
  );
};

export const runTwoPhaseGroups = async (
  groups: readonly DedupeGroup[],
  scope: DispatchScope,
): Promise<GroupScan[]> => {
  const firstPhaseDetectors = scope.enabled.filter((detector) => detector.id !== PI_STREAM_ID);
  const firstPass = await runFirstPhase(groups, scope, firstPhaseDetectors);
  const piDetector = scope.enabled.find((detector) => detector.id === PI_STREAM_ID);
  if (piDetector === undefined) {
    if (firstPhaseDetectors.length === 0) return finishGroups(firstPass, new Set(), scope);
    return firstPass;
  }
  const selections = selectPiGroups(firstPass, scope.config);
  const selected = selections.filter((selection) => selection.dispatch);
  const piScans = await runPiPhase({ selected, firstPass }, piDetector, scope);
  const processedFirstPass = completedFirstPass({
    firstPass,
    piScans,
    detectors: firstPhaseDetectors,
    scope,
  });
  const completed = mergeSelections(processedFirstPass, selections, piScans);
  return finishGroups(completed, new Set(piScans.map((scan) => scan.group.canonical.path)), scope);
};
