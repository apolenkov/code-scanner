// Packing of small files into shared detector requests (spec
// scan-orchestration-packing "packing of small files", docs/adr/0005). A pack is
// the unit that takes an admission slot: its members are re-read once,
// then every batching stream gets its own `Detector.batching.scanBatch`
// call over the subset it still needs, inside that stream's semaphore —
// and each member then goes through the ordinary per-group pipeline
// with those streams already resolved, so per-file cache, resume,
// history and the other streams behave exactly as before.

import type { DetectorId } from "../../domain/baseline/finding-kind.js";
import type { StreamOutcome } from "../safe-diagnostic/scan-aggregation.js";
import type { DispatchScope } from "../safe-diagnostic/scan-dispatch.js";
import type { GroupScan } from "../scan-stream-control/scan-types.js";
import type { DedupeGroup } from "../scan-stream-control/scan-types.js";
import type { Semaphore } from "../scan-stream-control/semaphore.js";
import type { BatchStream } from "./scan-pack-plan.js";
import { prescanPack } from "./scan-pack-prescan.js";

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

export interface RunUnitRequest {
  readonly members: readonly DedupeGroup[];
  readonly streams: readonly BatchStream[];
  readonly piEligible: ReadonlySet<string>;
  readonly scope: DispatchScope;
  readonly run: RunMember;
  readonly filesSem: Semaphore;
}

/** One dispatch unit: a single group, or a pack of small groups whose
 * batching streams each get one shared call over their own subset.
 * Settles per member, never throws; an internal failure of the shared
 * step fails the run fast, like a failing group does. */
export const runUnit = async (input: RunUnitRequest): Promise<Settled[]> => {
  const { members, streams, piEligible, scope, run, filesSem } = input;
  const gated = scope.hasFailed() || scope.hasSinkFailed() || scope.stop.check() !== undefined;
  if (streams.length === 0 || members.length === 1 || gated) {
    return Promise.all(members.map((group) => settle(run(group))));
  }
  try {
    const shared = await prescanPack({ groups: members, streams, piEligible, scope, filesSem });
    return await Promise.all(
      members.map((group) => settle(run(group, shared.get(group.canonical.sha256)))),
    );
  } catch (error) {
    if (scope.failFast.get() === undefined) scope.failFast.set(error);
    scope.failCtl.abort(error);
    return members.map(() => ({ status: "rejected", reason: error }));
  }
};
