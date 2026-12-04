import type { DatabaseSync, SQLOutputValue } from "node:sqlite";

import { HistoryOwnershipError } from "./history-types.js";
import { decodeQueuedRequest, queuedRequestOf } from "./queued-scan-request.js";
import type {
  QueuedScanRecord,
  QueueFailureCode,
  ScanQueueStore,
} from "./queued-scan-store.js";
import { ScanQueueError } from "./queued-scan-store.js";
import type { RunLock } from "./run-lock.js";
import { inWriteTransaction } from "./run-lock.js";

const QUEUE_LIMIT = 20;
const HISTORY_BOUND = 100;
const recordOf = (row: Record<string, SQLOutputValue>): QueuedScanRecord => ({
  ticketId: String(row.ticket_id),
  enqueuedAt: Number(row.enqueued_at),
  state: row.state as QueuedScanRecord["state"],
  request: decodeQueuedRequest(row.request_json),
  scanId: row.scan_id === null ? undefined : String(row.scan_id),
  errorCode:
    row.error_code === null ? undefined : (row.error_code as QueueFailureCode),
});
const queueStatements = (db: DatabaseSync) => ({
  byId: db.prepare("SELECT * FROM queued_scans WHERE ticket_id = ?"),
  byScan: db.prepare("SELECT * FROM queued_scans WHERE scan_id = ?"),
  pending: db.prepare(
    "SELECT * FROM queued_scans WHERE state = 'queued' ORDER BY sequence",
  ),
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

class SqliteScanQueue implements ScanQueueStore {
  private readonly stmts: ReturnType<typeof queueStatements>;
  constructor(
    private readonly db: DatabaseSync,
    private readonly lock: RunLock,
    private readonly now: () => number,
  ) {
    this.stmts = queueStatements(db);
  }
  get(id: string): QueuedScanRecord | undefined {
    const row = this.stmts.byId.get(id);
    return row === undefined ? undefined : recordOf(row);
  }
  pending(): readonly QueuedScanRecord[] {
    return this.stmts.pending.all().map(recordOf);
  }
  private hasScan(ticket: QueuedScanRecord): boolean {
    return (
      ticket.scanId !== undefined &&
      this.stmts.scan.get(ticket.scanId) !== undefined
    );
  }
  private live(ticket: QueuedScanRecord, staleMs: number): boolean {
    return (
      ticket.scanId !== undefined &&
      this.lock.lockState(ticket.scanId, staleMs)?.live === true
    );
  }
  /** Runs only under the write lock: scan existence outranks expired input. */
  private recoverLocked(
    id: string,
    staleMs: number,
    failure?: QueueFailureCode,
  ): boolean {
    const ticket = this.get(id);
    if (ticket?.state !== "queued") return false;
    if (this.hasScan(ticket)) {
      this.stmts.terminal.run("started", null, id);
      return true;
    }
    if (this.live(ticket, staleMs)) return false;
    const code =
      ticket.request === undefined
        ? "queue-request-invalid"
        : ticket.request.deadlineAt !== undefined &&
            Date.parse(ticket.request.deadlineAt) <= this.now()
          ? "deadline-past"
          : failure;
    if (code === undefined) return false;
    this.stmts.terminal.run("failed", code, id);
    return true;
  }
  enqueue(input: Parameters<ScanQueueStore["enqueue"]>[0]): QueuedScanRecord {
    return inWriteTransaction(this.db, () => {
      const request = queuedRequestOf(input.request);
      if (
        request === undefined ||
        !Number.isSafeInteger(input.enqueuedAt) ||
        input.enqueuedAt < 0
      )
        throw new ScanQueueError("queue-request-invalid");
      if (this.pending().length >= QUEUE_LIMIT)
        throw new ScanQueueError("queue-full");
      this.stmts.insert.run(
        input.ticketId,
        input.enqueuedAt,
        JSON.stringify({ v: 1, ...request }),
      );
      this.stmts.prune.run(HISTORY_BOUND);
      const ticket = this.get(input.ticketId);
      if (ticket === undefined) throw new Error("history: queue insert failed");
      return ticket;
    });
  }
  recover(id: string, staleMs: number, failure?: QueueFailureCode): boolean {
    return inWriteTransaction(this.db, () =>
      this.recoverLocked(id, staleMs, failure),
    );
  }
  acquire(
    id: string,
    scanId: string,
    owner: string,
    staleMs: number,
  ): string | undefined {
    return inWriteTransaction(this.db, () => {
      this.recoverLocked(id, staleMs);
      const ticket = this.get(id);
      if (
        ticket?.state !== "queued" ||
        String(this.stmts.pending.get()?.ticket_id) !== id ||
        (ticket.scanId !== undefined && ticket.scanId !== scanId)
      )
        return undefined;
      const token = this.lock.acquireRun(scanId, owner, staleMs);
      if (token !== undefined) this.stmts.claim.run(scanId, id);
      return token;
    });
  }
  cancel(id: string, staleMs: number): boolean {
    return inWriteTransaction(this.db, () => {
      const ticket = this.get(id);
      if (ticket?.state !== "queued") return false;
      if (this.hasScan(ticket)) {
        this.stmts.terminal.run("started", null, id);
        return false;
      }
      this.stmts.terminal.run("cancelled", null, id);
      if (ticket.scanId !== undefined)
        this.lock.requestStop(ticket.scanId, staleMs);
      return true;
    });
  }
  fail(
    id: string,
    code: QueueFailureCode,
    staleMs: number,
    owner?: string,
  ): boolean {
    return inWriteTransaction(this.db, () => {
      const ticket = this.get(id);
      if (ticket?.state !== "queued") return false;
      if (owner === undefined) return this.recoverLocked(id, staleMs, code);
      if (ticket.scanId === undefined || !this.lock.owns(owner, ticket.scanId))
        return false;
      this.stmts.terminal.run("failed", code, id);
      return true;
    });
  }
  /** Part of openScan's transaction: cancel and creation cannot interleave. */
  started(scanId: string): void {
    const row = this.stmts.byScan.get(scanId);
    if (row === undefined) return;
    if (row.state !== "queued") throw new HistoryOwnershipError();
    this.stmts.terminal.run("started", null, String(row.ticket_id));
  }
}

export const createQueuedScans = (
  db: DatabaseSync,
  lock: RunLock,
  now: () => number,
): {
  readonly api: ScanQueueStore;
  readonly started: (scanId: string) => void;
} => {
  const queue = new SqliteScanQueue(db, lock, now);
  return { api: queue, started: (scanId) => queue.started(scanId) };
};
