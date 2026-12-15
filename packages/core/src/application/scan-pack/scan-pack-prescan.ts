// Prescan pass of small-file packs: re-read members once and run each
// batching stream's shared scanBatch call, producing per-member outcomes.

import type { FileItem } from "../../domain/baseline/file-item.js";
import type { DetectorId } from "../../domain/baseline/finding-kind.js";
import { cacheKeyFor } from "../cache-deferred/cache.port.js";
import { freshOutcome } from "../cache-deferred/detector-outcome.js";
import type { DetectorResult } from "../detector.port.js";
import { canReusePiResult } from "../pi-coverage/pi-result-reuse.js";
import type { StreamOutcome } from "../safe-diagnostic/scan-aggregation.js";
import { elapsedMs, monotonicNow } from "../safe-diagnostic/scan-clock.js";
import type { DispatchScope } from "../safe-diagnostic/scan-dispatch.js";
import {
  batchSafely,
  isStreamAborted,
  signalForStream,
} from "../scan-stream-control/scan-stream-control.js";
import { readFailureOutcome } from "../scan-stream-control/scan-stream-resume.js";
import type { DedupeGroup } from "../scan-stream-control/scan-types.js";
import type { Semaphore } from "../scan-stream-control/semaphore.js";
import { rereadGroup } from "./reread-group.js";
import type { BatchStream } from "./scan-pack-plan.js";
import { needsBatchScan } from "./scan-pack-plan.js";
import { abortedOutcome } from "./scan-pipeline.js";

const aborted = (scope: DispatchScope): boolean => scope.runDeps.signal?.aborted === true;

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

interface OutcomeInsert {
  readonly prescanned: Prescanned;
  readonly member: DedupeGroup;
  readonly stream: BatchStream;
  readonly outcome: StreamOutcome;
}

const putOutcome = (input: OutcomeInsert): void => {
  const key = input.member.canonical.sha256;
  const perStream = input.prescanned.get(key) ?? new Map<DetectorId, StreamOutcome>();
  perStream.set(input.stream.detector.id, input.outcome);
  input.prescanned.set(key, perStream);
};

interface ReadMembersRequest {
  readonly groups: readonly DedupeGroup[];
  readonly streams: readonly BatchStream[];
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
  readonly filesSem: Semaphore;
}

interface ReadMembersState {
  readonly members: ReadMember[];
  readonly prescanned: Prescanned;
}

interface ApplyReadRequest {
  readonly state: ReadMembersState;
  readonly group: DedupeGroup | undefined;
  readonly read: { readonly item: FileItem | undefined; readonly failure: string | undefined };
  readonly request: ReadMembersRequest;
}

const neededStreams = (group: DedupeGroup, request: ReadMembersRequest): readonly BatchStream[] =>
  request.streams.filter((stream) =>
    needsBatchScan({
      group,
      stream,
      piEligible: request.piEligible,
      scope: request.scope,
    }),
  );

interface FailureOutcomesRequest {
  readonly state: ReadMembersState;
  readonly group: DedupeGroup;
  readonly neededBy: readonly BatchStream[];
  readonly failure: string;
}

const failureOutcomes = (input: FailureOutcomesRequest): void => {
  input.neededBy.forEach((stream) => {
    putOutcome({
      prescanned: input.state.prescanned,
      member: input.group,
      stream,
      outcome: {
        detector: stream.detector,
        outcome: readFailureOutcome(input.failure),
        status: "error",
      },
    });
  });
};

const applyRead = (input: ApplyReadRequest): void => {
  const { state, group, read, request } = input;
  if (group === undefined) return;
  const neededBy = neededStreams(group, request);
  if (read.item !== undefined) {
    if (neededBy.length === 0) return;
    state.members.push({ group, item: read.item, streams: neededBy });
    return;
  }
  if (read.failure !== undefined) {
    failureOutcomes({ state, group, neededBy, failure: read.failure });
  }
};

/** Re-read every member once; a read failure becomes that member's own
 * error outcome for every pack stream that still needed it. */
const readMembers = async (request: ReadMembersRequest): Promise<ReadMembersState> => {
  const reads = await Promise.all(
    request.groups.map((group) =>
      rereadGroup({
        group,
        config: request.scope.config,
        deps: request.scope.runDeps,
        filesSem: request.filesSem,
      }),
    ),
  );
  const state: ReadMembersState = { members: [], prescanned: new Map() };
  reads.forEach((read, index) => {
    applyRead({ state, group: request.groups[index], read, request });
  });
  return state;
};

/** Cache key for a batched member result — only for a stream whose
 * results may persist, the same gate as the per-file path. */
const memberCacheKey = (
  group: DedupeGroup,
  stream: BatchStream,
  scope: DispatchScope,
): string | undefined =>
  stream.detector.id !== "pi" || canReusePiResult(stream.detector.piReviewProvenance)
    ? cacheKeyFor(group.canonical.sha256, stream.detector, scope.config.configHash, group.paths)
    : undefined;

interface MemberOutcomeRequest {
  readonly member: ReadMember;
  readonly result: DetectorResult;
  readonly stream: BatchStream;
  readonly scope: DispatchScope;
  readonly callDurationMs: number;
}

/** A member's stream outcome from the shared result. The cache write is
 * gated like the per-file path: a stream without reusable provenance
 * (Pi unpinned) is never persisted. */
const memberOutcome = (input: MemberOutcomeRequest): StreamOutcome => {
  const { group, item } = input.member;
  const key = memberCacheKey(group, input.stream, input.scope);
  const outcome = {
    ...freshOutcome(input.result, key, {
      detector: input.stream.detector,
      group,
      config: input.scope.config,
      deps: input.scope.runDeps,
      item,
    }),
    callDurationMs: input.callDurationMs,
  };
  // Same rule as a per-file scan: a cancelled, unfinished result never counts,
  // but its findings survive.
  return streamGated(input.scope, input.stream) && outcome.status !== "checked"
    ? abortedOutcome(input.stream.detector, outcome, input.callDurationMs)
    : {
        detector: input.stream.detector,
        outcome,
        status: outcome.status,
        callDurationMs: input.callDurationMs,
      };
};

/** The shared call, timed, inside the caller's stream-semaphore slot. */
const callBatch = async (
  stream: BatchStream,
  members: readonly ReadMember[],
  scope: DispatchScope,
): Promise<
  { readonly results: readonly DetectorResult[]; readonly elapsed: number } | undefined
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

interface PrescanStreamRequest {
  readonly members: readonly ReadMember[];
  readonly stream: BatchStream;
  readonly scope: DispatchScope;
  readonly prescanned: Prescanned;
}

const recordOutcomes = (
  request: PrescanStreamRequest,
  subset: readonly ReadMember[],
  timed: { readonly results: readonly DetectorResult[]; readonly elapsed: number },
): void => {
  // The call is shared: each member is charged its share of the wall time.
  const callDurationMs = timed.elapsed / subset.length;
  subset.forEach((member, index) => {
    const result = timed.results[index];
    if (result === undefined) return;
    putOutcome({
      prescanned: request.prescanned,
      member: member.group,
      stream: request.stream,
      outcome: memberOutcome({
        member,
        result,
        stream: request.stream,
        scope: request.scope,
        callDurationMs,
      }),
    });
  });
};

/** One stream's shared call over its own subset of the pack members. */
const prescanStream = async (request: PrescanStreamRequest): Promise<void> => {
  const { members, stream, scope } = request;
  const subset = members.filter((member) => member.streams.includes(stream));
  const sem = scope.semaphores.get(stream.detector.id);
  if (subset.length === 0 || sem === undefined || streamGated(scope, stream)) {
    return;
  }
  const timed = await sem.run(() => callBatch(stream, subset, scope));
  if (timed === undefined) return;
  recordOutcomes(request, subset, timed);
};

interface PrescanPackRequest {
  readonly groups: readonly DedupeGroup[];
  readonly streams: readonly BatchStream[];
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
  readonly filesSem: Semaphore;
}

/**
 * The stream outcomes of every pack member, per detector: members are
 * read once through the shared files semaphore, then each batching
 * stream gets one `scanBatch` call over the members it still needs,
 * inside its own semaphore. A cancelled pack yields no entry, so the
 * ordinary per-group path records it as skipped.
 */
export const prescanPack = async (request: PrescanPackRequest): Promise<Prescanned> => {
  const read = await readMembers({
    groups: request.groups,
    streams: request.streams,
    piEligible: request.piEligible,
    scope: request.scope,
    filesSem: request.filesSem,
  });
  await request.streams.reduce<Promise<void>>(
    (previous, stream) =>
      previous.then(() =>
        prescanStream({
          members: read.members,
          stream,
          scope: request.scope,
          prescanned: read.prescanned,
        }),
      ),
    Promise.resolve(),
  );
  return read.prescanned;
};
