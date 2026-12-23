// SSE progress streaming for `code-scanner ui` (server.ts sibling):
// a live runManager job wins over a terminal scan row; a running scan
// without a local owner is polled from the store so a second
// `code-scanner ui` still sees progress. Keep-alive every 15 s; on client
// disconnect both timers and the subscription are cleaned up.

import type { ServerResponse } from "node:http";

import type { HistoryScanStatus, ScanRecord } from "@codescan/history";

import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import type { ProgressDto, UiProgressEvent } from "../cache-warning/dto.js";
import { progressChangeKey, scanProgressDto } from "../export/foreign-run.js";
import { gatesForScan } from "../fs/gates.js";
import {
  createMutableMap,
  createMutableSet,
  type MutableMap,
  type MutableSet,
} from "../lifecycle/mutable-collections.js";
import { checkedByAllFromFiles } from "../read/read-coverage.js";
import type { UiRouteContext } from "../resume/routes.js";
import { requireScan } from "../resume/routes.js";

const HTTP_OK = 200;
const SSE_KEEPALIVE_MS = 15_000;
const SSE_POLL_MS = 2000;

/** False when the socket buffer is full: the caller should hold back
 * progress until `drain`. */
const writeEvent = (res: ServerResponse, event: UiProgressEvent): boolean => {
  const { at } = event.data;
  return res.write(
    `id: ${String(at)}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`,
  );
};

const writeDone = (ctx: UiRouteContext, res: ServerResponse, status: HistoryScanStatus): void => {
  writeEvent(res, {
    type: "done",
    data: { status, at: ctx.now() },
  });
  res.end();
};

type GateExtras = Pick<ProgressDto, "checkedByAll" | "gates">;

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

interface WithGatesInput {
  readonly ctx: UiRouteContext;
  readonly scanId: string;
  readonly data: ProgressDto;
  readonly reuse: boolean;
}

const withGates = ({ ctx, scanId, data, reuse }: WithGatesInput): ProgressDto => {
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
  const files = ctx.store.consolidatedFiles(scanId);
  const extras: GateExtras = {
    checkedByAll: checkedByAllFromFiles(files, record.streams, data.perStream),
    gates: gatesForScan({
      store: ctx.store,
      manager: ctx.runManager,
      record,
      preloaded: { files, runs },
    }),
  };
  cache.set(key, { at: now, extras });
  return { ...data, ...extras };
};

const countersEvent = (
  ctx: UiRouteContext,
  record: Pick<ScanRecord, "progressDone" | "progressTotal" | "progress">,
): Extract<UiProgressEvent, { readonly type: "progress" }> => ({
  type: "progress",
  data: scanProgressDto(record, ctx.now()),
});

interface SinkState {
  readonly blocked: boolean;
  readonly closed: boolean;
  readonly pending: ProgressDto | undefined;
}

/** Per-client progress writer with backpressure: while the socket buffer
 * is full only the newest snapshot is kept (gates are computed when it is
 * finally written, so they stay fresh and nothing is computed for a client
 * that cannot read). `done` is never dropped. */
const createProgressSink = (ctx: UiRouteContext, res: ServerResponse, scanId: string) => {
  const state = createStateCell<SinkState>({ blocked: false, closed: false, pending: undefined });
  const write = (data: ProgressDto): void => {
    state.set({ ...state.get(), blocked: !writeEvent(res, { type: "progress", data }) });
  };
  const offer = (raw: ProgressDto, reuse = true): void => {
    const current = state.get();
    if (current.closed) return;
    if (current.blocked) {
      state.set({ ...current, pending: raw });
      return;
    }
    write(withGates({ ctx, scanId, data: raw, reuse }));
  };
  const close = (): void => {
    state.set({ ...state.get(), closed: true, pending: undefined });
  };
  // Write the held snapshot now: after `drain`, and before `done`.
  const finish = (): void => {
    const current = state.get();
    state.set({ ...current, blocked: false, pending: undefined });
    if (current.pending !== undefined) offer(current.pending, false);
  };
  res.on("drain", finish);
  return { offer, write, finish, close, isBlocked: () => state.get().blocked };
};

type ProgressSink = ReturnType<typeof createProgressSink>;

interface SubscribeJobInput {
  readonly ctx: UiRouteContext;
  readonly res: ServerResponse;
  readonly scanId: string;
  readonly unsubs: MutableSet<() => void>;
  readonly sink: ProgressSink;
}

const subscribeJob = ({ ctx, res, scanId, unsubs, sink }: SubscribeJobInput): boolean => {
  const active = ctx.runManager?.progress(scanId);
  if (active === undefined || ctx.runManager === undefined) {
    return false;
  }
  sink.offer(active, false);
  unsubs.add(
    ctx.runManager.subscribe(scanId, (event) => {
      if (event.type === "progress") {
        sink.offer(event.data);
        return;
      }
      sink.finish();
      writeEvent(res, event);
      res.end();
    }),
  );
  return true;
};

interface PollStoreInput {
  readonly ctx: UiRouteContext;
  readonly res: ServerResponse;
  readonly scanId: string;
  readonly lastKey: StateCell<string>;
  readonly sink: ProgressSink;
}

// No local job owner — snapshot store counters, poll for transitions.
// Dedup uses the shared progress key (done/total/perStream/activity/phase),
// so counter movement without done growth still emits while `at` alone does
// not.
const pollStore = ({ ctx, res, scanId, lastKey, sink }: PollStoreInput): void => {
  const current = ctx.store.getScan(scanId);
  if (current === undefined) {
    return;
  }
  // Terminal status first: `done` is never held back by a full buffer.
  if (current.status !== "running") {
    writeDone(ctx, res, current.status);
    return;
  }
  if (sink.isBlocked()) {
    return;
  }
  const event = countersEvent(ctx, current);
  const data = withGates({ ctx, scanId, data: event.data, reuse: true });
  const key = progressChangeKey(data);
  if (key !== lastKey.get()) {
    lastKey.set(key);
    sink.write(data);
  }
};

interface KeepAliveInput {
  readonly res: ServerResponse;
  readonly timers: MutableSet<ReturnType<typeof setInterval>>;
  readonly unsubs: MutableSet<() => void>;
}

const armKeepAlive = ({ res, timers, unsubs }: KeepAliveInput): void => {
  const cleanup = (): void => {
    Array.from(timers).forEach((timer) => {
      clearInterval(timer);
    });
    timers.clear();
    Array.from(unsubs).forEach((unsub) => {
      unsub();
    });
    unsubs.clear();
  };
  // A client that disconnects mid-stream emits `error` on the response
  // (ERR_STREAM_DESTROYED / EPIPE from a write racing res.end()); with no
  // listener that becomes an uncaught exception and takes the ui process
  // down, so cleanup hangs off both events.
  res.on("close", cleanup);
  res.on("error", cleanup);
  const keepAlive = setInterval(() => {
    res.write(": ka\n\n");
  }, SSE_KEEPALIVE_MS);
  keepAlive.unref();
  timers.add(keepAlive);
};

const writeProgressHeaders = (res: ServerResponse): void => {
  res.writeHead(HTTP_OK, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.write(": codescan-ui\n\n");
};

/** GET /api/scans/:id/progress — Server-Sent Events. Priority:
 * runManager job → terminal scan row → store polling. */
export const uiScanProgress = (ctx: UiRouteContext, res: ServerResponse, scanId: string): void => {
  const record = requireScan(ctx, scanId);
  writeProgressHeaders(res);
  const timers = createMutableSet<ReturnType<typeof setInterval>>();
  const unsubs = createMutableSet<() => void>();
  armKeepAlive({ res, timers, unsubs });
  const sink = createProgressSink(ctx, res, scanId);
  unsubs.add(sink.close);
  if (subscribeJob({ ctx, res, scanId, unsubs, sink })) {
    return;
  }
  if (record.status !== "running") {
    writeDone(ctx, res, record.status);
    return;
  }
  const initial = withGates({ ctx, scanId, data: countersEvent(ctx, record).data, reuse: false });
  sink.write(initial);
  const lastKey = createStateCell(progressChangeKey(initial));
  const poll = setInterval(() => {
    pollStore({ ctx, res, scanId, lastKey, sink });
  }, SSE_POLL_MS);
  poll.unref();
  timers.add(poll);
};
