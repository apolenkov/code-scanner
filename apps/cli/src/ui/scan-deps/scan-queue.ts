import { randomUUID } from "node:crypto";
import { basename } from "node:path";

import type { QueuedScanRecord } from "@codescan/history";
import { ScanQueueError } from "@codescan/history";

import { createStateCell } from "../../scan-command/state-cell.js";
import { isUiApiError, UiApiError } from "../add-stream/api.js";
import type {
  ApiQueue,
  ApiQueueTicket,
  StartScanRequest,
  StartScanResult,
} from "../cache-warning/dto.js";
import { queueFailureMessage, queueTerminalError } from "../queue/queue-failure.js";
import { recoverQueueTargets } from "../queue/queue-recovery.js";
import type {
  QueueContext,
  QueueDeps,
  QueueStartHooks,
  UiPersistentScanQueue,
} from "./scan-queue-types.js";
import {
  BUSY,
  DEADLINE_PAST,
  emptyQueueState,
  NOT_QUEUED,
  PREFLIGHT_FAILED,
  QUEUE_FULL,
  UNAVAILABLE,
} from "./scan-queue-types.js";

export type { QueueDeps, QueueStartHooks, UiPersistentScanQueue } from "./scan-queue-types.js";

const requireTicket = (ctx: QueueContext, id: string): QueuedScanRecord => {
  const ticket = ctx.deps.store.scanQueue.get(id);
  if (ticket === undefined) throw new UiApiError("not-found", "queue ticket not found");
  return ticket;
};

const position = (ctx: QueueContext, id: string): number =>
  ctx.deps.store.scanQueue.pending().findIndex((ticket) => ticket.ticketId === id) + 1;

const refresh = (ctx: QueueContext): readonly QueuedScanRecord[] => {
  ctx.deps.store.scanQueue
    .pending()
    .forEach((ticket) => ctx.deps.store.scanQueue.recover(ticket.ticketId, ctx.deps.staleMs));
  return ctx.deps.store.scanQueue.pending();
};

const busy = (ctx: QueueContext): boolean =>
  ctx.deps.store.currentRun(ctx.deps.staleMs) !== undefined;

const queued = (ctx: QueueContext, id: string): StartScanResult => ({
  ticketId: id,
  queued: true,
  position: position(ctx, id),
});

const reserveError = (error: ScanQueueError): UiApiError => {
  if (error.code === QUEUE_FULL) {
    return new UiApiError(QUEUE_FULL, "the scan queue is full (20 pending scans)");
  }
  return new UiApiError("invalid-request", "scan request cannot be saved safely");
};

const reserve = (ctx: QueueContext, request: StartScanRequest): QueuedScanRecord => {
  try {
    return ctx.deps.store.scanQueue.enqueue({
      ticketId: randomUUID(),
      enqueuedAt: ctx.deps.now(),
      request,
    });
  } catch (error) {
    if (error instanceof ScanQueueError) throw reserveError(error);
    throw error;
  }
};

const hooksFor = (ctx: QueueContext, ticketId: string): QueueStartHooks => ({
  ticketId,
  beforeAcquire: () => {
    if (ctx.state.get().closed || requireTicket(ctx, ticketId).state !== "queued") {
      throw new UiApiError(NOT_QUEUED, "the queued scan was cancelled");
    }
  },
  acquired: (abort) => {
    ctx.state.set({ ...ctx.state.get(), abort });
  },
});

const failTicket = (ctx: QueueContext, id: string, error: unknown): void => {
  if (ctx.state.get().closed || (isUiApiError(error) && error.code === BUSY)) return;
  const code =
    isUiApiError(error) && error.code === DEADLINE_PAST ? DEADLINE_PAST : PREFLIGHT_FAILED;
  ctx.deps.store.scanQueue.recover(id, ctx.deps.staleMs, code);
};

const repeatsPreflightFailure = (completed: QueuedScanRecord, error: unknown): boolean =>
  completed.state === "failed" &&
  isUiApiError(error) &&
  error.code === PREFLIGHT_FAILED &&
  completed.errorCode === error.code;

const isBusyQueued = (completed: QueuedScanRecord, error: unknown): boolean =>
  isUiApiError(error) && error.code === BUSY && completed.state === "queued";

const startFailure = (ctx: QueueContext, id: string, error: unknown): StartScanResult => {
  const completed = requireTicket(ctx, id);
  if (completed.state === "started" && completed.scanId !== undefined) {
    return { id: completed.scanId };
  }
  // The submitting client can receive the sanitized preflight diagnostics
  // from its own attempt. Persisted tickets retain only their fixed code.
  if (repeatsPreflightFailure(completed, error)) {
    throw error;
  }
  if (completed.state === "cancelled" || completed.state === "failed") {
    throw queueTerminalError(completed);
  }
  if (isBusyQueued(completed, error)) {
    return queued(ctx, id);
  }
  failTicket(ctx, id, error);
  throw error;
};

const schedule = (ctx: QueueContext): void => {
  if (ctx.state.get().closed) return;
  const timer = setTimeout(() => {
    ctx.state.set({ ...ctx.state.get(), timer: undefined });
    void pump(ctx);
  }, ctx.deps.pollIntervalMs);
  timer.unref();
  ctx.state.set({ ...ctx.state.get(), timer });
};

const pumpOnce = async (ctx: QueueContext): Promise<void> => {
  await recoverQueueTargets(ctx.deps.store, ctx.deps.staleMs, () => ctx.state.get().closed);
  const ticket = refresh(ctx)[0];
  if (
    ctx.state.get().closed ||
    ctx.state.get().launching ||
    busy(ctx) ||
    ticket?.request === undefined
  ) {
    return;
  }
  ctx.state.set({ ...ctx.state.get(), launching: true });
  try {
    await ctx.deps.start(ticket.request, hooksFor(ctx, ticket.ticketId));
  } catch (error) {
    failTicket(ctx, ticket.ticketId, error);
  } finally {
    ctx.state.set({ ...ctx.state.get(), launching: false, abort: undefined });
  }
};

const pump = async (ctx: QueueContext): Promise<void> => {
  if (ctx.state.get().closed) return;
  try {
    await pumpOnce(ctx);
  } catch {
    // A transient database failure must not strand the persisted queue.
  } finally {
    schedule(ctx);
  }
};

const submit = async (ctx: QueueContext, request: StartScanRequest): Promise<StartScanResult> => {
  if (ctx.state.get().closed) throw new UiApiError(UNAVAILABLE, "the run manager is shutting down");
  if (request.resumeFrom !== undefined) return ctx.deps.start(request);
  const waiting = refresh(ctx);
  const deferred = waiting.length > 0 || ctx.state.get().launching || busy(ctx);
  const ticket = reserve(ctx, request);
  if (deferred) return queued(ctx, ticket.ticketId);
  ctx.state.set({ ...ctx.state.get(), launching: true });
  try {
    const { id } = await ctx.deps.start(request, hooksFor(ctx, ticket.ticketId));
    return { id };
  } catch (error) {
    return startFailure(ctx, ticket.ticketId, error);
  } finally {
    ctx.state.set({ ...ctx.state.get(), abort: undefined, launching: false });
  }
};

const snapshot = (ctx: QueueContext): ApiQueue => {
  const run = ctx.deps.store.currentRun(ctx.deps.staleMs);
  const scan = run === undefined ? undefined : ctx.deps.store.getScan(run.scanId);
  return {
    items: refresh(ctx).flatMap((ticket, index) =>
      ticket.request === undefined
        ? []
        : [
            {
              ticketId: ticket.ticketId,
              targetDir: ticket.request.targetDir,
              repoName: basename(ticket.request.targetDir),
              position: index + 1,
              enqueuedAt: ticket.enqueuedAt,
            },
          ],
    ),
    active:
      scan === undefined
        ? null
        : {
            scanId: scan.id,
            targetDir: scan.targetDir,
            repoName: basename(scan.targetDir),
          },
  };
};

const ticketState = (ctx: QueueContext, ticketId: string): ApiQueueTicket => {
  ctx.deps.store.scanQueue.recover(ticketId, ctx.deps.staleMs);
  const current = requireTicket(ctx, ticketId);
  if (current.state === "queued") return { state: "queued", position: position(ctx, ticketId) };
  if (current.state === "started" && current.scanId !== undefined) {
    return { state: "started", scanId: current.scanId };
  }
  if (current.state === "failed") {
    const code = current.errorCode ?? PREFLIGHT_FAILED;
    return { state: "failed", error: { code, message: queueFailureMessage(code) } };
  }
  return { state: "cancelled" };
};

const cancel = (ctx: QueueContext, ticketId: string): void => {
  requireTicket(ctx, ticketId);
  if (!ctx.deps.store.scanQueue.cancel(ticketId, ctx.deps.staleMs)) {
    throw new UiApiError(NOT_QUEUED, "only a queued scan can be cancelled");
  }
};

const shutdown = (ctx: QueueContext): void => {
  ctx.state.set({ ...ctx.state.get(), closed: true });
  clearTimeout(ctx.state.get().timer);
  ctx.state.set({ ...ctx.state.get(), timer: undefined });
  ctx.state.get().abort?.();
};

/** SQLite is the shared ticket registry; run_lock is the sole claim lease. */
export const createUiPersistentScanQueue = (deps: QueueDeps): UiPersistentScanQueue => {
  const ctx: QueueContext = { deps, state: createStateCell(emptyQueueState()) };
  refresh(ctx);
  schedule(ctx);
  return {
    submit: (request) => submit(ctx, request),
    snapshot: () => snapshot(ctx),
    ticket: (ticketId) => ticketState(ctx, ticketId),
    cancel: (ticketId) => {
      cancel(ctx, ticketId);
    },
    shutdown: () => {
      shutdown(ctx);
    },
  };
};
