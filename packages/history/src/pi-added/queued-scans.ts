import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import { HistoryOwnershipError } from "../history-types/history-types.js";
import type { RunLock } from "../row-codecs/run-lock.js";
import { inWriteTransaction } from "../row-codecs/run-lock.js";
import { decodeQueuedRequest, queuedRequestOf } from "./queued-scan-request.js";
import type { QueuedScanRecord, QueueFailureCode, ScanQueueStore } from "./queued-scan-store.js";
import { ScanQueueError } from "./queued-scan-store.js";

const QUEUE_LIMIT = 20;
const HISTORY_BOUND = 100;

const recordOf = (row: Record<string, SQLOutputValue>): QueuedScanRecord => ({
  ticketId: String(row.ticket_id),
  enqueuedAt: Number(row.enqueued_at),
  state: row.state as QueuedScanRecord["state"],
  request: decodeQueuedRequest(row.request_json),
  scanId: row.scan_id === null ? undefined : String(row.scan_id),
  errorCode: row.error_code === null ? undefined : (row.error_code as QueueFailureCode),
});

const queueStatements = (db: DatabaseSync) => ({
  byId: db.prepare("SELECT * FROM queued_scans WHERE ticket_id = ?"),
  byScan: db.prepare("SELECT * FROM queued_scans WHERE scan_id = ?"),
  pending: db.prepare("SELECT * FROM queued_scans WHERE state = 'queued' ORDER BY sequence"),
  terminal: db.prepare(
    "UPDATE queued_scans SET state = ?, request_json = NULL, error_code = ? WHERE ticket_id = ? AND state = 'queued'",
  ),
  scan: db.prepare("SELECT 1 FROM scans WHERE id = ?"),
  insert: db.prepare(
    "INSERT INTO queued_scans (ticket_id,enqueued_at,state,request_json) VALUES (?,?,'queued',?)",
  ),
  claim: db.prepare("UPDATE queued_scans SET scan_id = ? WHERE ticket_id = ?"),
  prune: db.prepare(`DELETE FROM queued_scans WHERE sequence IN (
    SELECT sequence FROM queued_scans WHERE state != 'queued'
    AND NOT EXISTS (SELECT 1 FROM run_lock WHERE run_lock.scan_id = queued_scans.scan_id)
    ORDER BY sequence
    LIMIT MAX(0, (SELECT COUNT(*) FROM queued_scans) - ?))`),
});

type QueueStatements = ReturnType<typeof queueStatements>;

interface QueueCtx {
  readonly db: DatabaseSync;
  readonly stmts: QueueStatements;
  readonly lock: RunLock;
  readonly now: () => number;
}

const getRecord = (ctx: QueueCtx, id: string): QueuedScanRecord | undefined => {
  const row = ctx.stmts.byId.get(id);
  return row === undefined ? undefined : recordOf(row);
};

const pendingRecords = (ctx: QueueCtx): readonly QueuedScanRecord[] =>
  ctx.stmts.pending.all().map(recordOf);

const hasScan = (ctx: QueueCtx, ticket: QueuedScanRecord): boolean =>
  ticket.scanId !== undefined && ctx.stmts.scan.get(ticket.scanId) !== undefined;

const isLive = (ctx: QueueCtx, ticket: QueuedScanRecord, staleMs: number): boolean =>
  ticket.scanId !== undefined && ctx.lock.lockState(ticket.scanId, staleMs)?.live === true;

const failureCodeFor = (
  ctx: QueueCtx,
  ticket: QueuedScanRecord,
  failure: QueueFailureCode | undefined,
): QueueFailureCode | undefined => {
  if (ticket.request === undefined) return "queue-request-invalid";
  const deadlineAt = ticket.request.deadlineAt;
  if (deadlineAt !== undefined && Date.parse(deadlineAt) <= ctx.now()) return "deadline-past";
  return failure;
};

interface RecoverInput {
  readonly id: string;
  readonly staleMs: number;
  readonly failure?: QueueFailureCode;
}

/** Runs only under the write lock: scan existence outranks expired input. */
const recoverLocked = (ctx: QueueCtx, input: RecoverInput): boolean => {
  const ticket = getRecord(ctx, input.id);
  if (ticket?.state !== "queued") return false;
  if (hasScan(ctx, ticket)) {
    ctx.stmts.terminal.run("started", null, input.id);
    return true;
  }
  if (isLive(ctx, ticket, input.staleMs)) return false;
  const code = failureCodeFor(ctx, ticket, input.failure);
  if (code === undefined) return false;
  ctx.stmts.terminal.run("failed", code, input.id);
  return true;
};

const enqueueRecord = (
  ctx: QueueCtx,
  input: Parameters<ScanQueueStore["enqueue"]>[0],
): QueuedScanRecord =>
  inWriteTransaction(ctx.db, () => {
    const request = queuedRequestOf(input.request);
    if (request === undefined || !Number.isSafeInteger(input.enqueuedAt) || input.enqueuedAt < 0) {
      throw new ScanQueueError("queue-request-invalid");
    }
    if (pendingRecords(ctx).length >= QUEUE_LIMIT) throw new ScanQueueError("queue-full");
    ctx.stmts.insert.run(input.ticketId, input.enqueuedAt, JSON.stringify({ v: 1, ...request }));
    ctx.stmts.prune.run(HISTORY_BOUND);
    const ticket = getRecord(ctx, input.ticketId);
    if (ticket === undefined) throw new Error("history: queue insert failed");
    return ticket;
  });

const canAcquire = (
  ctx: QueueCtx,
  ticket: QueuedScanRecord,
  input: { readonly id: string; readonly scanId: string },
): boolean =>
  ticket.state === "queued" &&
  String(ctx.stmts.pending.get()?.ticket_id) === input.id &&
  (ticket.scanId === undefined || ticket.scanId === input.scanId);

interface AcquireInput {
  readonly id: string;
  readonly scanId: string;
  readonly owner: string;
  readonly staleMs: number;
}

const acquireTicket = (ctx: QueueCtx, input: AcquireInput): string | undefined =>
  inWriteTransaction(ctx.db, () => {
    recoverLocked(ctx, { id: input.id, staleMs: input.staleMs });
    const ticket = getRecord(ctx, input.id);
    if (ticket === undefined || !canAcquire(ctx, ticket, { id: input.id, scanId: input.scanId })) {
      return undefined;
    }
    const token = ctx.lock.acquireRun(input.scanId, input.owner, input.staleMs);
    if (token !== undefined) ctx.stmts.claim.run(input.scanId, input.id);
    return token;
  });

const cancelTicket = (ctx: QueueCtx, id: string, staleMs: number): boolean =>
  inWriteTransaction(ctx.db, () => {
    const ticket = getRecord(ctx, id);
    if (ticket?.state !== "queued") return false;
    if (hasScan(ctx, ticket)) {
      ctx.stmts.terminal.run("started", null, id);
      return false;
    }
    ctx.stmts.terminal.run("cancelled", null, id);
    if (ticket.scanId !== undefined) ctx.lock.requestStop(ticket.scanId, staleMs);
    return true;
  });

interface FailInput {
  readonly id: string;
  readonly code: QueueFailureCode;
  readonly staleMs: number;
  readonly owner?: string;
}

const failTicket = (ctx: QueueCtx, input: FailInput): boolean =>
  inWriteTransaction(ctx.db, () => {
    const ticket = getRecord(ctx, input.id);
    if (ticket?.state !== "queued") return false;
    if (input.owner === undefined) {
      return recoverLocked(ctx, { id: input.id, staleMs: input.staleMs, failure: input.code });
    }
    if (ticket.scanId === undefined || !ctx.lock.owns(input.owner, ticket.scanId)) return false;
    ctx.stmts.terminal.run("failed", input.code, input.id);
    return true;
  });

/** Part of openScan's transaction: cancel and creation cannot interleave. */
const startedTicket = (ctx: QueueCtx, scanId: string): void => {
  const row = ctx.stmts.byScan.get(scanId);
  if (row === undefined) return;
  if (row.state !== "queued") throw new HistoryOwnershipError();
  ctx.stmts.terminal.run("started", null, String(row.ticket_id));
};

const queueApi = (ctx: QueueCtx): ScanQueueStore => ({
  enqueue: (input) => enqueueRecord(ctx, input),
  pending: () => pendingRecords(ctx),
  get: (ticketId) => getRecord(ctx, ticketId),
  cancel: (ticketId, staleMs) => cancelTicket(ctx, ticketId, staleMs),
  acquire: (...args) =>
    acquireTicket(ctx, { id: args[0], scanId: args[1], owner: args[2], staleMs: args[3] }),
  recover: (ticketId, staleMs, failure) =>
    inWriteTransaction(ctx.db, () =>
      recoverLocked(ctx, {
        id: ticketId,
        staleMs,
        ...(failure === undefined ? {} : { failure }),
      }),
    ),
  fail: (...args) =>
    failTicket(ctx, {
      id: args[0],
      code: args[1],
      staleMs: args[2],
      ...(args[3] === undefined ? {} : { owner: args[3] }),
    }),
});

export interface ScanQueueApi {
  readonly api: ScanQueueStore;
  readonly started: (scanId: string) => void;
}

export const createQueuedScans = (
  db: DatabaseSync,
  lock: RunLock,
  now: () => number,
): ScanQueueApi => {
  const ctx: QueueCtx = { db, stmts: queueStatements(db), lock, now };
  return { api: queueApi(ctx), started: (scanId) => startedTicket(ctx, scanId) };
};
