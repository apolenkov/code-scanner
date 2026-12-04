// openHistory — the concrete HistoryStore on node:sqlite DatabaseSync.
// One prepared statement per access pattern; every recordGroup /
// recordReadVerdicts call is a single transaction so a crash cannot
// leave an emission half-persisted (spec dashboard-history: incremental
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

import { createConsolidatedRead } from "./consolidated-read.js";
import { createFileWrites } from "./file-writes.js";
import { findingFromRow } from "./history-finding-rows.js";
import type { HistoryOpenPlan } from "./history-reset.js";
import {
  preflightHistoryDatabase,
  resetValidatedDefaultV6,
} from "./history-reset.js";
import { fileFromRow, resumeKeyFromRow } from "./history-rows.js";
import { scanFromRow } from "./history-run-rows.js";
import { migrateHistorySchema } from "./history-schema.js";
import type {
  HistoryStore,
  ListScansQuery,
  OpenScanInput,
  ScanRecord,
} from "./history-store.js";
import { createManifestStore } from "./manifest-store.js";
import {
  pinHistoryFile,
  repinSidecars,
  validateHistoryPath,
} from "./pin-history.js";
import { createQueuedScans } from "./queued-scans.js";
import type { RunLock } from "./run-lock.js";
import { createRunLock, inWriteTransaction } from "./run-lock.js";
import { requestJsonOf } from "./scan-request-json.js";
import { createScanRuns } from "./scan-runs.js";

const HISTORY_DIR_NAME = ".code-scanner";
const HISTORY_DB_NAME = "history.db";
const MEMORY_DB = ":memory:";
/** Two writers (dashboard + scanner process) contend on the singleton
 * lock — brief writer waits beat instant SQLITE_BUSY. */
const BUSY_TIMEOUT_MS = 5000;

/** Default central history location (spec dashboard-history). */
export const defaultHistoryPath = (): string =>
  join(homedir(), HISTORY_DIR_NAME, HISTORY_DB_NAME);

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

/** Pragmas + schema migration, closing the handle on failure. WAL lets a
 * dashboard reader ignore a running scan's writes (live progress); on
 * ":memory:" it is a no-op. Sidecars re-pinned: a leftover from a dirty
 * close keeps its old mode until touched. */
const configureDb = (
  db: DatabaseSync,
  dbPath: string,
  plan: HistoryOpenPlan,
): void => {
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA journal_mode = WAL");
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    if (plan === "reset-v6") {
      // One transaction: a failed v11 creation rolls the v6 reset back.
      inWriteTransaction(db, () => {
        resetValidatedDefaultV6(db, dbPath, defaultHistoryPath());
        migrateHistorySchema(db);
      });
    } else {
      migrateHistorySchema(db);
    }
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
  listAll: db.prepare(
    `SELECT ${SCANS_COLUMNS} FROM scans ${NEWEST_FIRST} LIMIT ? OFFSET ?`,
  ),
  listByDir: db.prepare(
    `SELECT ${SCANS_COLUMNS} FROM scans WHERE target_dir = ? ${NEWEST_FIRST} LIMIT ? OFFSET ?`,
  ),
  rebase: db.prepare(
    "UPDATE scans SET config_hash = ?, request_json = ? WHERE id = ?",
  ),
  doneKeys: db.prepare("SELECT resume_key FROM groups_done WHERE scan_id = ?"),
  findingRows: db.prepare(
    `SELECT finding_id, kind, severity, detector_ids_json, paths_json,
       excerpt_masked, span_json, confidence, detector_version, engines_json,
       rule_ids_json, pi_reviews_json
     FROM findings WHERE scan_id = ? ORDER BY finding_id`,
  ),
  fileRows: db.prepare(
    `SELECT path, sha256, verdict, skip_reason, error_code, streams_json,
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

const insertScanRow = (
  stmts: ScanRowStatements,
  input: OpenScanInput,
): void => {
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

const listScans = (
  stmts: ScanRowStatements,
  query: ListScansQuery,
): readonly ScanRecord[] =>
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
  findings: (scanId: string) =>
    stmts.findingRows.all(scanId).map(findingFromRow),
  files: (scanId: string) => stmts.fileRows.all(scanId).map(fileFromRow),
  completedKeys: (scanId: string) =>
    new Set(stmts.doneKeys.all(scanId).map(resumeKeyFromRow)),
  schemaVersion: () => {
    const row = db.prepare("PRAGMA user_version").get();
    return Number(row?.user_version);
  },
  // The async module-level backup API — the ONLY export path; portable
  // copies are produced from the snapshot, never by querying the live
  // database (spec dashboard-history C7).
  backupTo: (file: string) => backup(db, file).then(() => undefined),
  close: () => {
    db.close();
  },
});

/** Opens (and migrates) the history database at dbPath. The directory is
 * pinned 0700 and the file 0600 before SQLite opens it; ":memory:" skips
 * all of it — the test/short-lived contour where no file exists. */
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
  queue: ReturnType<typeof createQueuedScans>,
  stmts: ScanRowStatements,
  input: OpenScanInput,
): void => {
  queue.started(input.id);
  insertScanRow(stmts, input);
};

export const openHistory = (
  dbPath: string,
  options: OpenHistoryOptions = {},
): HistoryStore => {
  if (dbPath !== MEMORY_DB) {
    // Reject unsafe objects before the read-only probe without changing
    // the permissions that authorize an existing v6 database reset.
    validateHistoryPath(dbPath);
  }
  const plan =
    dbPath === MEMORY_DB
      ? "fresh"
      : preflightHistoryDatabase(dbPath, defaultHistoryPath());
  if (dbPath !== MEMORY_DB) pinHistoryFile(dbPath);
  const db = new DatabaseSync(dbPath);
  configureDb(db, dbPath, plan);

  const now = options.now ?? Date.now;
  const { lock, stmts, queue } = wireOpenDatabase(db, now);
  const scanById = (scanId: string): ScanRecord => requireScan(stmts, scanId);

  const runs = createScanRuns(db, {
    rebaseScanRow: (scanId, configHash, request) => {
      stmts.rebase.run(configHash, requestJsonOf(request), scanId);
    },
    lock,
    now,
    insertScanRow: (input) => insertQueuedScanRow(queue, stmts, input),
    requireScan: scanById,
  });
  const writes = createFileWrites(db, { lock, requireScan: scanById });
  const manifest = createManifestStore(db, lock);
  const { judgments, ...consolidated } = createConsolidatedRead(db);

  return {
    scanQueue: queue.api,
    ...lockApi(lock),
    ...runsApi(runs),
    ...writes,
    ...manifest,
    judgments,
    ...consolidated,
    ...scanRowsApi(db, stmts),
  };
};
