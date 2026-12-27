// Adds the gates and the coverage of a scan to its progress snapshot, with a short cache.

import { createMutableMap, type MutableMap } from "../../state/mutable-collections.js";
import type { ProgressDto } from "../contract/dto.js";
import { progressChangeKey } from "../export/foreign-run.js";
import { scanAssessment } from "../gates/assessment.js";
import { checkedByAllFromFiles } from "../read/read-coverage.js";
import { coveredFiles } from "../read/read-tools.js";
import type { UiRouteContext } from "../routes/routes.js";

type GateExtras = Pick<ProgressDto, "checkedByAll" | "gates" | "outcome">;

/** Gates are shared by every tab of a scan: N subscribers on one snapshot
 * would otherwise read the file table N times. Only periodic progress may
 * reuse an entry (`reuse`); the initial snapshot and the flush before `done`
 * always recompute. An entry serves only the identical snapshot
 * (progressChangeKey), retry state, scan status, liveness, skipped streams
 * and run history, and never outlives this window. */
const GATES_CACHE_MS = 1000;
interface GateCacheEntry {
  readonly at: number;
  readonly extras: GateExtras;
}
type GatesCache = MutableMap<string, GateCacheEntry>;
const gatesCaches = new WeakMap<UiRouteContext, GatesCache>();

const gatesCacheFor = (ctx: UiRouteContext): GatesCache => {
  const existing = gatesCaches.get(ctx);
  if (existing !== undefined) return existing;
  const created = createMutableMap<string, GateCacheEntry>();
  gatesCaches.set(ctx, created);
  return created;
};

type ScanRecordValue = NonNullable<ReturnType<UiRouteContext["store"]["getScan"]>>;

interface GatesCacheKeyInput {
  readonly ctx: UiRouteContext;
  readonly record: ScanRecordValue;
  readonly runs: ReturnType<UiRouteContext["store"]["scanRuns"]>;
  readonly data: ProgressDto;
}

const gatesCacheKey = ({ ctx, record, runs, data }: GatesCacheKeyInput): string =>
  JSON.stringify([
    record.id,
    progressChangeKey(data),
    record.status,
    ctx.runManager?.progress(record.id) !== undefined,
    record.streamState?.skipped ?? [],
    [...(ctx.runManager?.retryAttempts?.(record.id) ?? [])],
    runs.map((run) => [run.id, run.status, run.finishedAt, run.doneAtEnd]),
  ]);

const gateExtras = ({ ctx, record, runs, data }: GatesCacheKeyInput): GateExtras => {
  const files = coveredFiles(ctx.store, record, runs);
  const active =
    record.status === "running" ||
    (runs.at(-1)?.status === "running" &&
      (ctx.store.lockState(record.id)?.live === true ||
        ctx.runManager?.progress(record.id) !== undefined));
  const { gates, outcome } = scanAssessment({
    store: ctx.store,
    manager: ctx.runManager,
    record,
    files,
    rawRuns: runs,
    activeJob: active ? data : null,
    interrupted: false,
  });
  return {
    checkedByAll: checkedByAllFromFiles(files, { streams: record.streams, runs }, data.perStream),
    gates,
    outcome,
  };
};
interface WithGatesInput {
  readonly ctx: UiRouteContext;
  readonly scanId: string;
  readonly data: ProgressDto;
  readonly reuse: boolean;
}

export const withGates = ({ ctx, scanId, data, reuse }: WithGatesInput): ProgressDto => {
  const record = ctx.store.getScan(scanId);
  if (record === undefined) return data;
  const runs = ctx.store.scanRuns(scanId);
  const cache = gatesCacheFor(ctx);
  const key = gatesCacheKey({ ctx, record, runs, data });
  const now = ctx.now();
  const fresh = (at: number): boolean => now >= at && now - at < GATES_CACHE_MS;
  const hit = cache.get(key);
  if (reuse && hit !== undefined && fresh(hit.at)) {
    return { ...data, ...hit.extras };
  }
  Array.from(cache.entries()).forEach(([other, entry]) => {
    if (!fresh(entry.at)) cache.delete(other);
  });
  const extras = gateExtras({ ctx, record, runs, data });
  cache.set(key, { at: now, extras });
  return { ...data, ...extras };
};
