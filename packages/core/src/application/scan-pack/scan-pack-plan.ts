// Plan of the packs (spec scan-orchestration-packing "packing of small files"):
// which groups share one batched detector call. Pure over the group list,
// cache and resume state — deterministic.

import { cacheKeyFor } from "../cache-deferred/cache.port.js";
import type { Detector, DetectorBatching } from "../detector.port.js";
import { canReusePiResult } from "../pi-coverage/pi-result-reuse.js";
import type { DispatchScope } from "../safe-diagnostic/scan-dispatch.js";
import { streamResumed, streamSkipped } from "../scan-stream-control/scan-stream-resume.js";
import type { DedupeGroup } from "../scan-stream-control/scan-types.js";

/** Members per pack, whatever their size — keeps a pack of tiny files
 * from fanning into thousands of concurrent group tasks. */
const MAX_PACK_MEMBERS = 1000;

export interface BatchStream {
  readonly detector: Detector;
  readonly batching: DetectorBatching;
}

/** Every enabled stream that declares the batching capability, in
 * enabled order — several may share one dispatch (e.g. AGW and a custom
 * stream; Pi always runs its own phase). */
export const batchStreamsOf = (enabled: readonly Detector[]): readonly BatchStream[] =>
  enabled.flatMap((detector) =>
    detector.batching === undefined ? [] : [{ detector, batching: detector.batching }],
  );

export interface BatchScanRequest {
  readonly group: DedupeGroup;
  readonly stream: BatchStream;
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
}

/** A member this stream still needs fresh: real content, not
 * technically skipped for the stream, neither resumed nor cached. A
 * stream without reusable provenance (Pi unpinned) never reads the
 * store, so it re-packs every run. */
export const needsBatchScan = (request: BatchScanRequest): boolean => {
  const { group, stream, piEligible, scope } = request;
  const { detector } = stream;
  if (
    group.skippedReason !== undefined ||
    group.canonical.sizeBytes === 0 ||
    streamSkipped(group, detector, piEligible)
  ) {
    return false;
  }
  const reusable = detector.id !== "pi" || canReusePiResult(detector.piReviewProvenance);
  return (
    streamResumed({ group, detector, config: scope.config, deps: scope.runDeps }) === undefined &&
    (!reusable ||
      scope.runDeps.cache.get(
        cacheKeyFor(group.canonical.sha256, detector, scope.config.configHash, group.paths),
      ) === undefined)
  );
};

interface PackableRequest {
  readonly group: DedupeGroup;
  readonly streams: readonly BatchStream[];
  readonly maxItem: number;
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
}

/** A group joins a pack when at least one stream still needs it and it
 * fits the smallest per-item budget of the streams. */
const packable = (request: PackableRequest): boolean =>
  request.group.canonical.sizeBytes <= request.maxItem &&
  request.streams.some((stream) =>
    needsBatchScan({
      group: request.group,
      stream,
      piEligible: request.piEligible,
      scope: request.scope,
    }),
  );

interface PackPlanState {
  readonly units: readonly (readonly number[])[];
  readonly unit: readonly number[];
  readonly unitIndex: number | undefined;
  readonly bytes: number;
}

interface PackPlanRequest {
  readonly streams: readonly BatchStream[];
  readonly maxItem: number;
  readonly maxBatch: number;
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
}

const addPackable = (
  state: PackPlanState,
  entry: readonly [number, DedupeGroup],
  request: PackPlanRequest,
): PackPlanState => {
  const [index, group] = entry;
  const { sizeBytes } = group.canonical;
  const cut =
    state.unit.length > 0 &&
    (state.bytes + sizeBytes > request.maxBatch || state.unit.length >= MAX_PACK_MEMBERS);
  const base: PackPlanState = cut ? { ...state, unit: [], unitIndex: undefined, bytes: 0 } : state;
  if (base.unit.length === 0) {
    const unit = [index];
    return {
      units: [...base.units, unit],
      unit,
      unitIndex: base.units.length,
      bytes: base.bytes + sizeBytes,
    };
  }
  const unit = [...base.unit, index];
  const units = base.units.map((entry, position) => (position === base.unitIndex ? unit : entry));
  return { units, unit, unitIndex: base.unitIndex, bytes: base.bytes + sizeBytes };
};

const planStep = (
  state: PackPlanState,
  [index, group]: readonly [number, DedupeGroup],
  request: PackPlanRequest,
): PackPlanState => {
  const canPack = packable({
    group,
    streams: request.streams,
    maxItem: request.maxItem,
    piEligible: request.piEligible,
    scope: request.scope,
  });
  if (!canPack) {
    return { ...state, units: [...state.units, [index]] };
  }
  return addPackable(state, [index, group], request);
};

/**
 * Dispatch units as arrays of indices into `groups`: greedy in group
 * order over the groups that need a batched scan for at least one
 * stream, cut at the smallest byte budget of the streams (or the member
 * cap); everything else, and a pack of one, is a unit of one and takes
 * the ordinary path. Deterministic for a given group list, cache and
 * resume state.
 */
export interface PlanUnitsRequest {
  readonly groups: readonly DedupeGroup[];
  readonly streams: readonly BatchStream[];
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
}

export const planUnits = (input: PlanUnitsRequest): readonly (readonly number[])[] => {
  const { groups, streams, piEligible, scope } = input;
  if (streams.length === 0) return groups.map((_, index) => [index]);
  const maxItem = Math.min(...streams.map(({ batching }) => batching.maxItemBytes));
  const maxBatch = Math.min(...streams.map(({ batching }) => batching.maxBatchBytes));
  const request: PackPlanRequest = { streams, maxItem, maxBatch, piEligible, scope };
  return groups
    .map((group, index): readonly [number, DedupeGroup] => [index, group])
    .reduce<PackPlanState>((state, entry) => planStep(state, entry, request), {
      units: [],
      unit: [],
      unitIndex: undefined,
      bytes: 0,
    }).units;
};
