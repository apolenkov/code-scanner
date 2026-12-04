// Plan of the packs (spec scan-orchestration "packing of small files"):
// which groups share one batched detector call. Pure over the group list,
// cache and resume state — deterministic.

import { cacheKey } from "./cache.port.js";
import type { Detector, DetectorBatching } from "./detector.port.js";
import { canReusePiResult } from "./pi-result-reuse.js";
import type { DispatchScope } from "./scan-dispatch.js";
import { streamResumed, streamSkipped } from "./scan-stream-resume.js";
import type { DedupeGroup } from "./scan-types.js";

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
export const batchStreamsOf = (
  enabled: readonly Detector[],
): readonly BatchStream[] =>
  enabled.flatMap((detector) =>
    detector.batching === undefined
      ? []
      : [{ detector, batching: detector.batching }],
  );

/** A member this stream still needs fresh: real content, not
 * technically skipped for the stream, neither resumed nor cached. A
 * stream without reusable provenance (Pi unpinned) never reads the
 * store, so it re-packs every run. */
export const needsBatchScan = (
  group: DedupeGroup,
  stream: BatchStream,
  piEligible: ReadonlySet<string>,
  scope: DispatchScope,
): boolean => {
  const { detector } = stream;
  if (
    group.skippedReason !== undefined ||
    group.canonical.sizeBytes === 0 ||
    streamSkipped(group, detector, piEligible)
  ) {
    return false;
  }
  const reusable =
    detector.id !== "pi" || canReusePiResult(detector.piReviewProvenance);
  return (
    streamResumed(group, detector, scope.config, scope.runDeps) === undefined &&
    (!reusable ||
      scope.runDeps.cache.get(
        cacheKey(
          group.canonical.sha256,
          detector.version,
          scope.config.configHash,
        ),
      ) === undefined)
  );
};

/** A group joins a pack when at least one stream still needs it and it
 * fits the smallest per-item budget of the streams. */
const packable = (
  group: DedupeGroup,
  streams: readonly BatchStream[],
  maxItem: number,
  piEligible: ReadonlySet<string>,
  scope: DispatchScope,
): boolean =>
  group.canonical.sizeBytes <= maxItem &&
  streams.some((stream) => needsBatchScan(group, stream, piEligible, scope));

/**
 * Dispatch units as arrays of indices into `groups`: greedy in group
 * order over the groups that need a batched scan for at least one
 * stream, cut at the smallest byte budget of the streams (or the member
 * cap); everything else, and a pack of one, is a unit of one and takes
 * the ordinary path. Deterministic for a given group list, cache and
 * resume state.
 */
export const planUnits = (
  groups: readonly DedupeGroup[],
  streams: readonly BatchStream[],
  piEligible: ReadonlySet<string>,
  scope: DispatchScope,
): readonly (readonly number[])[] => {
  if (streams.length === 0) return groups.map((_, index) => [index]);
  const maxItem = Math.min(
    ...streams.map(({ batching }) => batching.maxItemBytes),
  );
  const maxBatch = Math.min(
    ...streams.map(({ batching }) => batching.maxBatchBytes),
  );
  const units: number[][] = [];
  const open = { unit: [] as number[], bytes: 0 };
  for (const [index, group] of groups.entries()) {
    if (!packable(group, streams, maxItem, piEligible, scope)) {
      units.push([index]);
      continue;
    }
    const { sizeBytes } = group.canonical;
    if (
      open.unit.length > 0 &&
      (open.bytes + sizeBytes > maxBatch ||
        open.unit.length >= MAX_PACK_MEMBERS)
    ) {
      open.unit = [];
      open.bytes = 0;
    }
    if (open.unit.length === 0) units.push(open.unit);
    open.unit.push(index);
    open.bytes += sizeBytes;
  }
  return units;
};
