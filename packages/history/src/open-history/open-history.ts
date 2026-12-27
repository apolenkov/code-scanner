// openHistory — the concrete HistoryStore on node:sqlite DatabaseSync.
// One prepared statement per access pattern; every recordGroup /
// recordReadVerdicts call is a single transaction so a crash cannot
// leave an emission half-persisted (spec dashboard-history-resume: incremental
// writes make a run resumable). Run ownership (run_lock fencing) lives
// in run-lock.ts and is threaded through every mutating method; the
// per-table write/read machinery lives in file-writes.ts, scan-runs.ts
// and consolidated-read.ts — this file owns the database handle, the
// scans/findings/files read statements and composition.
//
// Permissions mirror the cache adapter: the db directory is pinned 0700
// and the file itself 0600 — masked findings stay sensitive. The file is
// created with the mode up front because SQLite's -wal/-shm sidecars
// inherit the main file's permissions, and a post-hoc chmod would leave
// a world-readable window while the db is open.

import { homedir } from "node:os";
import { join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

import type { HistoryOpenPlan } from "../database/history-preflight.js";
import { BUSY_TIMEOUT_MS, preflightHistoryDatabase } from "../database/history-preflight.js";
import { createHistorySchema, ensureToolColumn } from "../database/history-schema.js";
import { pinHistoryFile, repinSidecars, validateHistoryPath } from "../database/pin-history.js";
import type { RunLock } from "../database/run-lock.js";
import { createRunLock } from "../database/run-lock.js";
import { createFileWrites } from "../file-writes/file-writes.js";
import type { HistoryStore, ListScansQuery, OpenScanInput, ScanRecord } from "../history-store.js";
import { requestJsonOf } from "../json-columns/scan-request-json.js";
import { findingFromRow } from "../rows/history-finding-rows.js";
import { fileFromRow, resumeKeyFromRow } from "../rows/history-rows.js";
import { scanFromRow } from "../rows/history-run-rows.js";
import type { ScanQueueApi } from "../scan-queue/queued-scans.js";
import { createQueuedScans } from "../scan-queue/queued-scans.js";
import { createConsolidatedRead } from "../scan-runs/consolidated-read.js";
import { createManifestStore } from "../scan-runs/manifest-store.js";
import { createScanRuns } from "../scan-runs/scan-runs.js";

const HISTORY_DIR_NAME = ".code-scanner";
const HISTORY_DB_NAME = "history.db";
const MEMORY_DB = ":memory:";
/** Two writers (dashboard + scanner process) contend on the singleton
 * lock — brief writer waits beat instant SQLITE_BUSY. */

/** Default central history location (spec dashboard-history). */
export const defaultHistoryPath = (): string => join(homedir(), HISTORY_DIR_NAME, HISTORY_DB_NAME);

const SCANS_COLUMNS =
  "id, target_dir, head_sha, started_at, finished_at, status, " +
  "streams_json, config_hash, reveal, progress_done, progress_total, " +
  "summary_json, request_json, progress_json, stream_state_json";
const NEWEST_FIRST = "ORDER BY started_at DESC, rowid DESC";

export interface OpenHistoryOptions {
  /** Clock override for lock heartbeat/steal thresholds — tests inject a
   * fake clock to advance staleness deterministically. */
  readonly now?: () => number;
}

const SQLITE_BUSY = 5;
const WAL_RETRY_MS = 25;

const tryEnableWal = (db: DatabaseSync): Error | undefined => {
  try {
    db.exec("PRAGMA journal_mode = WAL");
    return undefined;
  } catch (error) {
    if (!(error instanceof Error) || Reflect.get(error, "errcode") !== SQLITE_BUSY) throw error;
    return error;
  }
};

/** A journal-mode transition can return SQLITE_BUSY without invoking its busy handler. */
const enableWal = (db: DatabaseSync): void => {
  const deadline = performance.now() + BUSY_TIMEOUT_MS;
  const pause = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
  for (;;) {
    const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
    db.exec(`PRAGMA busy_timeout = ${String(remaining)}`);
    const busy = tryEnableWal(db);
    if (busy === undefined) return;
    const left = deadline - performance.now();
    if (left <= 0) throw busy;
    Atomics.wait(pause, 0, 0, Math.min(WAL_RETRY_MS, left));
  }
};

/** Pragmas + schema of a new database, closing the handle on failure. WAL lets a
 * dashboard reader ignore a running scan's writes (live progress); on
 * ":memory:" it is a no-op. Sidecars re-pinned: a leftover from a dirty
 * close keeps its old mode until touched. */
const configureDb = (db: DatabaseSync, dbPath: string, plan: HistoryOpenPlan): void => {
  try {
    db.exec("PRAGMA foreign_keys = ON");
    enableWal(db);
    db.exec(`PRAGMA busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
    if (plan === "fresh") createHistorySchema(db);
    else ensureToolColumn(db);
    if (dbPath !== MEMORY_DB) {
      repinSidecars(dbPath);
    }
  } catch (error) {
    db.close();
    throw error;
  }
};

const prepareScanRowStatements = (db: DatabaseSync) => ({
  insertScan: db.prepare(
    `INSERT INTO scans (${SCANS_COLUMNS}) VALUES (?, ?, ?, ?, NULL, 'running', ?, ?, ?, 0, ?, NULL, ?, NULL, NULL)`,
  ),
  scanById: db.prepare(`SELECT ${SCANS_COLUMNS} FROM scans WHERE id = ?`),
  listAll: db.prepare(`SELECT ${SCANS_COLUMNS} FROM scans ${NEWEST_FIRST} LIMIT ? OFFSET ?`),
  listByDir: db.prepare(
    `SELECT ${SCANS_COLUMNS} FROM scans WHERE target_dir = ? ${NEWEST_FIRST} LIMIT ? OFFSET ?`,
  ),
  rebase: db.prepare("UPDATE scans SET config_hash = ?, request_json = ? WHERE id = ?"),
  doneKeys: db.prepare("SELECT resume_key FROM groups_done WHERE scan_id = ?"),
  findingRows: db.prepare(
    `SELECT finding_id, kind, severity, detector_ids_json, paths_json,
       excerpt_masked, span_json, confidence, detector_version, engines_json,
       rule_ids_json, pi_reviews_json
     FROM findings WHERE scan_id = ? ORDER BY finding_id`,
  ),
  fileRows: db.prepare(
    `SELECT path, sha256, verdict, skip_reason, error_code, streams_json, oss_states_json,
       pi_status, pi_reason, pi_selection_reason
     FROM files WHERE scan_id = ? ORDER BY path`,
  ),
});

type ScanRowStatements = ReturnType<typeof prepareScanRowStatements>;

const requireScan = (stmts: ScanRowStatements, scanId: string): ScanRecord => {
  const row = stmts.scanById.get(scanId);
  if (row === undefined) {
    throw new Error(`history: unknown scan ${JSON.stringify(scanId)}`);
  }
  return scanFromRow(row);
};

const insertScanRow = (stmts: ScanRowStatements, input: OpenScanInput): void => {
  const request = input.request;
  stmts.insertScan.run(
    input.id,
    input.targetDir,
    input.headSha ?? null,
    input.startedAt,
    JSON.stringify(input.streams),
    input.configHash,
    input.reveal ? 1 : 0,
    input.total,
    request === undefined ? null : requestJsonOf(request),
  );
};

const listScans = (stmts: ScanRowStatements, query: ListScansQuery): readonly ScanRecord[] =>
  (query.targetDir === undefined
    ? stmts.listAll.all(query.limit, query.offset)
    : stmts.listByDir.all(query.targetDir, query.limit, query.offset)
  ).map(scanFromRow);

const lockApi = (lock: RunLock) => ({
  acquireRun: lock.acquireRun,
  pulseRun: lock.pulseRun,
  releaseRun: lock.releaseRun,
  requestStop: lock.requestStop,
  lockState: lock.lockState,
  currentRun: lock.currentRun,
});

const runsApi = (runs: ReturnType<typeof createScanRuns>) => {
  const { finishScan, updateProgress, ...rest } = runs;
  return { ...rest, finishScan, updateProgress };
};

const scanRowsApi = (db: DatabaseSync, stmts: ScanRowStatements) => ({
  listScans: (query: ListScansQuery) => listScans(stmts, query),
  getScan: (scanId: string) => {
    const row = stmts.scanById.get(scanId);
    return row === undefined ? undefined : scanFromRow(row);
  },
  findings: (scanId: string) => stmts.findingRows.all(scanId).map(findingFromRow),
  files: (scanId: string) => stmts.fileRows.all(scanId).map(fileFromRow),
  completedKeys: (scanId: string) => new Set(stmts.doneKeys.all(scanId).map(resumeKeyFromRow)),
  schemaVersion: () => {
    const row = db.prepare("PRAGMA user_version").get();
    return Number(row?.user_version);
  },
  // The async module-level backup API — the ONLY export path; portable
  // copies are produced from the snapshot, never by querying the live
  // database (spec dashboard-history).
  backupTo: (file: string) => backup(db, file).then(() => undefined),
  close: () => {
    db.close();
  },
});

/** Post-open wiring: a throw here must not leave the handle (and its
 * -wal/-shm sidecars) open, which configureDb alone does not cover. */
const wireOpenDatabase = (db: DatabaseSync, now: () => number) => {
  try {
    const lock = createRunLock(db, now);
    return {
      lock,
      queue: createQueuedScans(db, lock, now),
      stmts: prepareScanRowStatements(db),
    };
  } catch (error) {
    db.close();
    throw error;
  }
};

const insertQueuedScanRow = (
  queue: ScanQueueApi,
  stmts: ScanRowStatements,
  input: OpenScanInput,
): void => {
  queue.started(input.id);
  insertScanRow(stmts, input);
};

interface HistoryDatabaseParts {
  readonly db: DatabaseSync;
  readonly stmts: ScanRowStatements;
  readonly lock: RunLock;
  readonly queue: ScanQueueApi;
  readonly now: () => number;
}

const connectHistory = (dbPath: string, options: OpenHistoryOptions): HistoryDatabaseParts => {
  if (dbPath !== MEMORY_DB) {
    // Reject unsafe objects before the read-only probe; a refused database
    // keeps its permissions.
    validateHistoryPath(dbPath);
  }
  const plan = dbPath === MEMORY_DB ? "fresh" : preflightHistoryDatabase(dbPath);
  if (dbPath !== MEMORY_DB) pinHistoryFile(dbPath);
  const db = new DatabaseSync(dbPath);
  configureDb(db, dbPath, plan);
  const now = options.now ?? Date.now;
  const { lock, stmts, queue } = wireOpenDatabase(db, now);
  return { db, stmts, lock, queue, now };
};

const buildScanRuns = (parts: HistoryDatabaseParts, scanById: (scanId: string) => ScanRecord) =>
  createScanRuns(parts.db, {
    rebaseScanRow: (scanId, configHash, request) => {
      parts.stmts.rebase.run(configHash, requestJsonOf(request), scanId);
    },
    lock: parts.lock,
    now: parts.now,
    insertScanRow: (input) => {
      insertQueuedScanRow(parts.queue, parts.stmts, input);
    },
    requireScan: scanById,
  });

const buildHistoryStore = (parts: HistoryDatabaseParts): HistoryStore => {
  const scanById = (scanId: string): ScanRecord => requireScan(parts.stmts, scanId);
  const runs = buildScanRuns(parts, scanById);
  const writes = createFileWrites(parts.db, { lock: parts.lock, requireScan: scanById });
  const manifest = createManifestStore(parts.db, parts.lock);
  const { judgments, ...consolidated } = createConsolidatedRead(parts.db);
  return {
    scanQueue: parts.queue.api,
    ...lockApi(parts.lock),
    ...runsApi(runs),
    ...writes,
    ...manifest,
    judgments,
    ...consolidated,
    ...scanRowsApi(parts.db, parts.stmts),
  };
};

/** Opens the history database at dbPath, creating it when absent. The
 * directory is pinned 0700 and the file 0600 before SQLite opens it for
 * writing; ":memory:" skips all of it — the test/short-lived contour where no
 * file exists. */
export const openHistory = (dbPath: string, options: OpenHistoryOptions = {}): HistoryStore =>
  buildHistoryStore(connectHistory(dbPath, options));
