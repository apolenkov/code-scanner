// SSE progress streaming for `code-scanner ui` (ui-server.ts sibling):
// a live runManager job wins over a terminal scan row; a running scan
// without a local owner is polled from the store so a second
// `code-scanner ui` still sees progress. Keep-alive every 15 s; on client
// disconnect both timers and the subscription are cleaned up.

import type { ServerResponse } from "node:http";

import type { HistoryScanStatus, ScanRecord } from "@codescan/history";

import type { ProgressDto, UiProgressEvent } from "./ui-dto.js";
import { progressChangeKey, scanProgressDto } from "./ui-foreign-run.js";
import { gatesForScan } from "./ui-gates.js";
import { checkedByAllFromFiles } from "./ui-read-coverage.js";
import type { UiRouteContext } from "./ui-routes.js";
import { requireScan } from "./ui-routes.js";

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

const writeDone = (
  ctx: UiRouteContext,
  res: ServerResponse,
  status: HistoryScanStatus,
): void => {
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
type GatesCache = Map<
  string,
  { readonly at: number; readonly extras: GateExtras }
>;
const gatesCaches = new WeakMap<UiRouteContext, GatesCache>();

const gatesCacheKey = (
  ctx: UiRouteContext,
  record: NonNullable<ReturnType<UiRouteContext["store"]["getScan"]>>,
  runs: ReturnType<UiRouteContext["store"]["scanRuns"]>,
  data: ProgressDto,
): string =>
  JSON.stringify([
    record.id,
    progressChangeKey(data),
    record.status,
    ctx.runManager?.progress(record.id) !== undefined,
    record.streamState?.skipped ?? [],
    [...(ctx.runManager?.retryAttempts?.(record.id) ?? [])],
    runs.map((run) => [run.id, run.status, run.finishedAt, run.doneAtEnd]),
  ]);

const withGates = (
  ctx: UiRouteContext,
  scanId: string,
  data: ProgressDto,
  reuse: boolean,
): ProgressDto => {
  const record = ctx.store.getScan(scanId);
  if (record === undefined) return data;
  const runs = ctx.store.scanRuns(scanId);
  const cache = gatesCaches.get(ctx) ?? (new Map() as GatesCache);
  gatesCaches.set(ctx, cache);
  const key = gatesCacheKey(ctx, record, runs, data);
  const now = ctx.now();
  const fresh = (at: number): boolean => now >= at && now - at < GATES_CACHE_MS;
  const hit = cache.get(key);
  if (reuse && hit !== undefined && fresh(hit.at)) {
    return { ...data, ...hit.extras };
  }
  for (const [other, entry] of cache) {
    if (!fresh(entry.at)) cache.delete(other);
  }
  const files = ctx.store.consolidatedFiles(scanId);
  const extras: GateExtras = {
    checkedByAll: checkedByAllFromFiles(files, record.streams, data.perStream),
    gates: gatesForScan(ctx.store, ctx.runManager, record, { files, runs }),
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

/** Per-client progress writer with backpressure: while the socket buffer
 * is full only the newest snapshot is kept (gates are computed when it is
 * finally written, so they stay fresh and nothing is computed for a client
 * that cannot read). `done` is never dropped. */
const createProgressSink = (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
) => {
  const flow: {
    blocked: boolean;
    closed: boolean;
    pending: ProgressDto | undefined;
  } = { blocked: false, closed: false, pending: undefined };
  const write = (data: ProgressDto): void => {
    flow.blocked = !writeEvent(res, { type: "progress", data });
  };
  const offer = (raw: ProgressDto, reuse = true): void => {
    if (flow.closed) return;
    if (flow.blocked) {
      flow.pending = raw;
      return;
    }
    write(withGates(ctx, scanId, raw, reuse));
  };
  const close = (): void => {
    flow.closed = true;
    flow.pending = undefined;
  };
  // Write the held snapshot now: after `drain`, and before `done`.
  const finish = (): void => {
    flow.blocked = false;
    const raw = flow.pending;
    flow.pending = undefined;
    if (raw !== undefined) offer(raw, false);
  };
  res.on("drain", finish);
  return { offer, write, finish, close, isBlocked: () => flow.blocked };
};

type ProgressSink = ReturnType<typeof createProgressSink>;

const subscribeJob = (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
  unsubs: (() => void)[],
  sink: ProgressSink,
): boolean => {
  const active = ctx.runManager?.progress(scanId);
  if (active === undefined || ctx.runManager === undefined) {
    return false;
  }
  sink.offer(active, false);
  unsubs.push(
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

// No local job owner — snapshot store counters, poll for transitions.
// Dedup uses the shared progress key (done/total/perStream/activity/phase),
// so counter movement without done growth still emits while `at` alone does
// not.
const pollStore = (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
  last: { key: string },
  sink: ProgressSink,
): void => {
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
  const data = withGates(ctx, scanId, event.data, true);
  const key = progressChangeKey(data);
  if (key !== last.key) {
    last.key = key;
    sink.write(data);
  }
};

const armKeepAlive = (
  res: ServerResponse,
  timers: ReturnType<typeof setInterval>[],
  unsubs: (() => void)[],
): void => {
  const cleanup = (): void => {
    for (const timer of timers.splice(0)) {
      clearInterval(timer);
    }
    for (const unsub of unsubs.splice(0)) {
      unsub();
    }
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
  timers.push(keepAlive);
};

/** GET /api/scans/:id/progress — Server-Sent Events. Priority (C8):
 * runManager job → terminal scan row → store polling. */
export const uiScanProgress = (
  ctx: UiRouteContext,
  res: ServerResponse,
  scanId: string,
): void => {
  const record = requireScan(ctx, scanId);
  res.writeHead(HTTP_OK, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.write(": codescan-ui\n\n");
  const timers: ReturnType<typeof setInterval>[] = [];
  const unsubs: (() => void)[] = [];
  armKeepAlive(res, timers, unsubs);
  const sink = createProgressSink(ctx, res, scanId);
  unsubs.push(sink.close);
  if (subscribeJob(ctx, res, scanId, unsubs, sink)) {
    return;
  }
  if (record.status !== "running") {
    writeDone(ctx, res, record.status);
    return;
  }
  const initial = withGates(
    ctx,
    scanId,
    countersEvent(ctx, record).data,
    false,
  );
  sink.write(initial);
  const last = { key: progressChangeKey(initial) };
  const poll = setInterval(() => {
    pollStore(ctx, res, scanId, last, sink);
  }, SSE_POLL_MS);
  poll.unref();
  timers.push(poll);
};
