// run_lock — the singleton ownership row (spec dashboard-history C3).
// One atomic UPSERT acquires or steals the lock; every fenced write in
// the store conditions on owner_token inside a BEGIN IMMEDIATE
// transaction, so a lock stolen mid-run can never interleave a write
// between the ownership check and the statements it guards.
//
// heartbeat_at is a LIVENESS signal only: a live foreign lock refuses
// acquire and accepts requestStop; a stale one (heartbeat older than
// staleMs) may be stolen. Ownership proof is always the token check in
// the writing transaction — never the heartbeat's age.

import type { DatabaseSync } from "node:sqlite";

import type { RunLockPulse, RunLockSnapshot } from "./history-store.js";
import { HistoryOwnershipError } from "./history-store.js";
import { rollbackQuietly } from "./rollback-quietly.js";

/** Default steal threshold — a lock silent this long is presumed dead. */
export const DEFAULT_LOCK_STALE_MS = 45_000;

/** Runs fn inside one write transaction. BEGIN IMMEDIATE takes the
 * database write lock up front, so the ownership check and the writes it
 * guards cannot be split by another process's UPSERT — a contender
 * blocks on busy_timeout and loses instead of interleaving. */
export const inWriteTransaction = <T>(db: DatabaseSync, fn: () => T): T => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    rollbackQuietly(db, error);
    throw error;
  }
};

export interface RunLock {
  readonly acquireRun: (
    scanId: string,
    owner: string,
    staleMs: number,
  ) => string | undefined;
  readonly pulseRun: (token: string) => RunLockPulse;
  readonly releaseRun: (token: string) => void;
  readonly requestStop: (scanId: string, staleMs?: number) => boolean;
  readonly lockState: (
    scanId: string,
    staleMs?: number,
  ) => RunLockSnapshot | undefined;
  readonly currentRun: (
    staleMs?: number,
  ) => { readonly scanId: string } | undefined;
  /** Throws HistoryOwnershipError when owner is given but no longer owns
   * the lock or does not own `scanId`, or when owner is omitted while any
   * run owns it. Call inside a write transaction (IMMEDIATE) so the check
   * and guarded writes are atomic. `undefined` is allowed only when no
   * run is active. */
  readonly assertOwner: (owner: string | undefined, scanId?: string) => void;
  /** Soft-write counterpart of assertOwner: false = fenced out. */
  readonly owns: (owner: string | undefined, scanId?: string) => boolean;
}

const prepareRunLockStatements = (db: DatabaseSync) => ({
  // Single-statement acquire/steal: the UPSERT lands only when no row
  // exists, the same owner already holds it, or the heartbeat is stale —
  // changes=1 means the lock is ours. Anything else is a live foreign
  // owner and returns undefined. Synchronous — there is no await in the
  // store, so the atomic-before-await contract holds by construction.
  acquire: db.prepare(
    `INSERT INTO run_lock (id, owner_token, pid, scan_id, heartbeat_at,
       stop_requested)
     VALUES (1, ?, ?, ?, ?, 0)
     ON CONFLICT (id) DO UPDATE SET
       owner_token = excluded.owner_token,
       pid = excluded.pid,
       scan_id = excluded.scan_id,
       heartbeat_at = excluded.heartbeat_at,
       stop_requested = 0
     WHERE run_lock.owner_token = excluded.owner_token
        OR run_lock.heartbeat_at < ?`,
  ),
  pulse: db.prepare(
    "UPDATE run_lock SET heartbeat_at = ? WHERE owner_token = ?",
  ),
  lockByToken: db.prepare(
    "SELECT scan_id, stop_requested FROM run_lock WHERE owner_token = ?",
  ),
  anyLock: db.prepare("SELECT 1 FROM run_lock WHERE id = 1"),
  currentRun: db.prepare(
    "SELECT scan_id FROM run_lock WHERE id = 1 AND heartbeat_at >= ?",
  ),
  release: db.prepare("DELETE FROM run_lock WHERE owner_token = ?"),
  requestStopStmt: db.prepare(
    `UPDATE run_lock SET stop_requested = 1
     WHERE scan_id = ? AND heartbeat_at >= ?`,
  ),
  lockByScan: db.prepare(
    `SELECT heartbeat_at, stop_requested, pid FROM run_lock
     WHERE scan_id = ?`,
  ),
});

type RunLockStatements = ReturnType<typeof prepareRunLockStatements>;

const owns = (
  stmts: RunLockStatements,
  owner: string | undefined,
  scanId?: string,
): boolean => {
  if (owner === undefined) {
    return stmts.anyLock.get() === undefined;
  }
  const row = stmts.lockByToken.get(owner);
  return row !== undefined && (scanId === undefined || row.scan_id === scanId);
};

const lockStateOf = (
  stmts: RunLockStatements,
  now: () => number,
  scanId: string,
  staleMs: number,
):
  | {
      live: boolean;
      stopRequested: boolean;
      heartbeatAt: number;
      pid: number;
    }
  | undefined => {
  const row = stmts.lockByScan.get(scanId);
  if (row === undefined) {
    return undefined;
  }
  const heartbeatAt = Number(row.heartbeat_at);
  return {
    live: heartbeatAt >= now() - staleMs,
    stopRequested: row.stop_requested === 1,
    heartbeatAt,
    pid: Number(row.pid),
  };
};

export const createRunLock = (db: DatabaseSync, now: () => number): RunLock => {
  const stmts = prepareRunLockStatements(db);
  return {
    acquireRun: (scanId, owner, staleMs) =>
      stmts.acquire.run(owner, process.pid, scanId, now(), now() - staleMs)
        .changes > 0
        ? owner
        : undefined,
    pulseRun: (token) => {
      const owned = stmts.pulse.run(now(), token).changes > 0;
      const row = stmts.lockByToken.get(token);
      return { owned, stopRequested: row?.stop_requested === 1 };
    },
    releaseRun: (token) => {
      stmts.release.run(token);
    },
    requestStop: (scanId, staleMs = DEFAULT_LOCK_STALE_MS) =>
      stmts.requestStopStmt.run(scanId, now() - staleMs).changes > 0,
    lockState: (scanId, staleMs = DEFAULT_LOCK_STALE_MS) =>
      lockStateOf(stmts, now, scanId, staleMs),
    currentRun: (staleMs = DEFAULT_LOCK_STALE_MS) => {
      const row = stmts.currentRun.get(now() - staleMs);
      return row === undefined ? undefined : { scanId: String(row.scan_id) };
    },
    assertOwner: (owner, scanId) => {
      if (!owns(stmts, owner, scanId)) {
        throw new HistoryOwnershipError();
      }
    },
    owns: (owner, scanId) => owns(stmts, owner, scanId),
  };
};
