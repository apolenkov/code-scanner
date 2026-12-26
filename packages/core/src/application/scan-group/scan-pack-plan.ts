// Plan of the packs (spec scan-orchestration-packing "packing of small files"):
// which groups share one batched detector call. Pure over the group list,
// cache and resume state — deterministic.

import { canReusePiResult } from "../pi/pi-result-reuse.js";
import { cacheKeyFor } from "../ports/cache.port.js";
import type { Detector, DetectorBatching } from "../ports/detector.port.js";
import { streamResumed, streamSkipped } from "../scan-control/scan-stream-resume.js";
import type { DispatchScope } from "../scan-dispatch/scan-dispatch.js";
import type { DedupeGroup } from "../scan-result/scan-types.js";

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
  readonly streams: readonly BatchStream[];
  readonly maxItem: number;
  readonly maxBatch: number;
  readonly maxMembers: number;
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
}

/** A group joins a pack when at least one stream still needs it and it
 * fits the smallest per-item budget of the streams. */
const packable = (group: DedupeGroup, request: PackableRequest): boolean =>
  group.canonical.sizeBytes <= request.maxItem &&
  request.streams.some((stream) =>
    needsBatchScan({
      group,
      stream,
      piEligible: request.piEligible,
      scope: request.scope,
    }),
  );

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

interface PackCursor {
  readonly unit: number[];
  readonly bytes: number;
}

interface PlanGroupRequest {
  readonly index: number;
  readonly group: DedupeGroup;
  readonly units: number[][];
  readonly cursor: PackCursor;
  readonly request: PackableRequest;
}

const nextCursor = (cursor: PackCursor, sizeBytes: number, limits: PackableRequest): PackCursor =>
  cursor.unit.length > 0 &&
  (cursor.bytes + sizeBytes > limits.maxBatch || cursor.unit.length >= limits.maxMembers)
    ? { unit: [], bytes: 0 }
    : cursor;

const planGroup = (input: PlanGroupRequest): PackCursor => {
  if (!packable(input.group, input.request)) {
    input.units.push([input.index]);
    return input.cursor;
  }
  const { sizeBytes } = input.group.canonical;
  const cursor = nextCursor(input.cursor, sizeBytes, input.request);
  if (cursor.unit.length === 0) input.units.push(cursor.unit);
  cursor.unit.push(input.index);
  return { unit: cursor.unit, bytes: cursor.bytes + sizeBytes };
};

export const planUnits = (input: PlanUnitsRequest): readonly (readonly number[])[] => {
  const { groups, streams, piEligible, scope } = input;
  if (streams.length === 0) return groups.map((_, index) => [index]);
  const maxItem = Math.min(...streams.map(({ batching }) => batching.maxItemBytes));
  const maxBatch = Math.min(...streams.map(({ batching }) => batching.maxBatchBytes));
  const maxMembers = Math.min(
    MAX_PACK_MEMBERS,
    ...streams.map(({ batching }) => batching.maxMembers ?? MAX_PACK_MEMBERS),
  );
  const request: PackableRequest = { streams, maxItem, maxBatch, maxMembers, piEligible, scope };
  const units: number[][] = [];
  let cursor: PackCursor = { unit: [], bytes: 0 };
  for (const [index, group] of groups.entries()) {
    cursor = planGroup({ index, group, units, cursor, request });
  }
  return units;
};
