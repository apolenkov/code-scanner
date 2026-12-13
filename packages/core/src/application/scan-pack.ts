// Packing of small files into shared detector requests (spec
// scan-orchestration-packing "packing of small files", docs/adr/0005). A pack is
// the unit that takes an admission slot: its members are re-read once,
// then every batching stream gets its own `Detector.batching.scanBatch`
// call over the subset it still needs, inside that stream's semaphore —
// and each member then goes through the ordinary per-group pipeline
// with those streams already resolved, so per-file cache, resume,
// history and the other streams behave exactly as before.

import type { FileItem } from "../domain/file-item.js";
import type { DetectorId } from "../domain/finding-kind.js";
import { cacheKeyFor } from "./cache.port.js";
import type { DetectorResult } from "./detector.port.js";
import { freshOutcome } from "./detector-outcome.js";
import { canReusePiResult } from "./pi-result-reuse.js";
import type { StreamOutcome } from "./scan-aggregation.js";
import { elapsedMs, monotonicNow } from "./scan-clock.js";
import type { DispatchScope } from "./scan-dispatch.js";
import type { BatchStream } from "./scan-pack-plan.js";
import { needsBatchScan } from "./scan-pack-plan.js";
import { abortedOutcome, rereadGroup } from "./scan-pipeline.js";
import {
  batchSafely,
  isStreamAborted,
  signalForStream,
} from "./scan-stream-control.js";
import { readFailureOutcome } from "./scan-stream-resume.js";
import type { DedupeGroup, GroupScan } from "./scan-types.js";
import type { Semaphore } from "./semaphore.js";

const aborted = (scope: DispatchScope): boolean =>
  scope.runDeps.signal?.aborted === true;

/** A stream skipped mid-run must not start its shared call: without
 * this gate the ordinary per-group path would still record it, but the
 * batch slot stays held for the whole shared call. */
const streamGated = (scope: DispatchScope, stream: BatchStream): boolean =>
  aborted(scope) || isStreamAborted(scope.runDeps, stream.detector.id);

interface ReadMember {
  readonly group: DedupeGroup;
  readonly item: FileItem;
  /** The pack streams that still need this member — its scanBatch subset. */
  readonly streams: readonly BatchStream[];
}

/** Prescanned stream outcomes per member: sha256 → detector id → outcome. */
type Prescanned = Map<string, Map<DetectorId, StreamOutcome>>;

const putOutcome = (
  out: Prescanned,
  member: DedupeGroup,
  stream: BatchStream,
  outcome: StreamOutcome,
): void => {
  const key = member.canonical.sha256;
  const perStream = out.get(key) ?? new Map<DetectorId, StreamOutcome>();
  perStream.set(stream.detector.id, outcome);
  out.set(key, perStream);
};

/** Re-read every member once; a read failure becomes that member's own
 * error outcome for every pack stream that still needed it. */
const readMembers = async (
  groups: readonly DedupeGroup[],
  streams: readonly BatchStream[],
  piEligible: ReadonlySet<string>,
  scope: DispatchScope,
  filesSem: Semaphore,
  out: Prescanned,
): Promise<readonly ReadMember[]> => {
  const reads = await Promise.all(
    groups.map((group) =>
      rereadGroup(group, scope.config, scope.runDeps, filesSem),
    ),
  );
  return reads.flatMap(({ item, failure }, index): ReadMember[] => {
    const group = groups[index];
    if (group === undefined) return [];
    const neededBy = streams.filter((stream) =>
      needsBatchScan(group, stream, piEligible, scope),
    );
    if (item !== undefined) {
      return neededBy.length === 0 ? [] : [{ group, item, streams: neededBy }];
    }
    if (failure !== undefined) {
      for (const stream of neededBy) {
        putOutcome(out, group, stream, {
          detector: stream.detector,
          outcome: readFailureOutcome(failure),
          status: "error",
        });
      }
    }
    return [];
  });
};

/** Cache key for a batched member result — only for a stream whose
 * results may persist, the same gate as the per-file path. */
const memberCacheKey = (
  group: DedupeGroup,
  stream: BatchStream,
  scope: DispatchScope,
): string | undefined =>
  stream.detector.id !== "pi" ||
  canReusePiResult(stream.detector.piReviewProvenance)
    ? cacheKeyFor(
        group.canonical.sha256,
        stream.detector,
        scope.config.configHash,
        group.paths,
      )
    : undefined;

/** A member's stream outcome from the shared result. The cache write is
 * gated like the per-file path: a stream without reusable provenance
 * (Pi unpinned) is never persisted. */
const memberOutcome = (
  { group, item }: ReadMember,
  result: DetectorResult,
  stream: BatchStream,
  scope: DispatchScope,
  callDurationMs: number,
): StreamOutcome => {
  const key = memberCacheKey(group, stream, scope);
  const outcome = {
    ...freshOutcome(result, key, {
      detector: stream.detector,
      group,
      config: scope.config,
      deps: scope.runDeps,
      item,
    }),
    callDurationMs,
  };
  // Same rule as a per-file scan: a cancelled, unfinished result never counts,
  // but its findings survive.
  return streamGated(scope, stream) && outcome.status !== "checked"
    ? abortedOutcome(stream.detector, outcome, callDurationMs)
    : {
        detector: stream.detector,
        outcome,
        status: outcome.status,
        callDurationMs,
      };
};

/** The shared call, timed, inside the caller's stream-semaphore slot. */
const callBatch = async (
  stream: BatchStream,
  members: readonly ReadMember[],
  scope: DispatchScope,
): Promise<
  | { readonly results: readonly DetectorResult[]; readonly elapsed: number }
  | undefined
> => {
  if (aborted(scope) || scope.stop.check() !== undefined) return undefined;
  const started = monotonicNow(scope.runDeps);
  const results = await batchSafely(
    stream.batching,
    members.map(({ item }) => item),
    signalForStream(scope.runDeps, stream.detector.id),
  );
  return { results, elapsed: elapsedMs(started, monotonicNow(scope.runDeps)) };
};

/** One stream's shared call over its own subset of the pack members. */
const prescanStream = async (
  members: readonly ReadMember[],
  stream: BatchStream,
  scope: DispatchScope,
  out: Prescanned,
): Promise<void> => {
  const subset = members.filter((member) => member.streams.includes(stream));
  const sem = scope.semaphores.get(stream.detector.id);
  if (subset.length === 0 || sem === undefined || streamGated(scope, stream)) {
    return;
  }
  const timed = await sem.run(() => callBatch(stream, subset, scope));
  // The call is shared: each member is charged its share of the wall time.
  for (const [index, member] of subset.entries()) {
    const result = timed?.results[index];
    if (timed === undefined || result === undefined) continue;
    putOutcome(
      out,
      member.group,
      stream,
      memberOutcome(
        member,
        result,
        stream,
        scope,
        timed.elapsed / subset.length,
      ),
    );
  }
};

/**
 * The stream outcomes of every pack member, per detector: members are
 * read once through the shared files semaphore, then each batching
 * stream gets one `scanBatch` call over the members it still needs,
 * inside its own semaphore. A cancelled pack yields no entry, so the
 * ordinary per-group path records it as skipped.
 */
const prescanPack = async (
  groups: readonly DedupeGroup[],
  streams: readonly BatchStream[],
  piEligible: ReadonlySet<string>,
  scope: DispatchScope,
  filesSem: Semaphore,
): Promise<Prescanned> => {
  const out: Prescanned = new Map();
  const members = await readMembers(
    groups,
    streams,
    piEligible,
    scope,
    filesSem,
    out,
  );
  for (const stream of streams) {
    await prescanStream(members, stream, scope, out);
  }
  return out;
};

export type Settled = PromiseSettledResult<GroupScan | undefined>;

const settle = (promise: Promise<GroupScan | undefined>): Promise<Settled> =>
  promise.then(
    (value): Settled => ({ status: "fulfilled", value }),
    (error: unknown): Settled => ({ status: "rejected", reason: error }),
  );

/** Runs one member through the ordinary per-group path. */
export type RunMember = (
  group: DedupeGroup,
  prescanned?: ReadonlyMap<DetectorId, StreamOutcome>,
) => Promise<GroupScan | undefined>;

/** One dispatch unit: a single group, or a pack of small groups whose
 * batching streams each get one shared call over their own subset.
 * Settles per member, never throws; an internal failure of the shared
 * step fails the run fast, like a failing group does. */
export const runUnit = async (
  members: readonly DedupeGroup[],
  streams: readonly BatchStream[],
  piEligible: ReadonlySet<string>,
  scope: DispatchScope,
  run: RunMember,
  filesSem: Semaphore,
): Promise<Settled[]> => {
  const gated =
    scope.hasFailed() ||
    scope.hasSinkFailed() ||
    scope.stop.check() !== undefined;
  if (streams.length === 0 || members.length === 1 || gated) {
    return Promise.all(members.map((group) => settle(run(group))));
  }
  try {
    const shared = await prescanPack(
      members,
      streams,
      piEligible,
      scope,
      filesSem,
    );
    return await Promise.all(
      members.map((group) =>
        settle(run(group, shared.get(group.canonical.sha256))),
      ),
    );
  } catch (error) {
    scope.failFast.error ??= error;
    scope.failCtl.abort(error);
    return members.map(() => ({ status: "rejected", reason: error }));
  }
};
