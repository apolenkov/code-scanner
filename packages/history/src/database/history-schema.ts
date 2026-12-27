// The history database schema (spec dashboard-history). openHistory creates it
// for a new database in one transaction and opens no other version; the next
// schema change adds a migration from this one.

import type { DatabaseSync } from "node:sqlite";

import { inWriteTransaction } from "./run-lock.js";

export const HISTORY_SCHEMA_VERSION = 12;

// Every v12 result writer updates the base columns. Invalidate even on a
// same-value rewrite: only a tool-aware writer restores the evidence, in
// the same transaction and after writing the base result.
const CLEAR_TOOL_MARKS = `CREATE TRIGGER IF NOT EXISTS clear_oss_states
  AFTER UPDATE OF sha256, streams_json, verdict, error_code, skip_reason ON files
  WHEN NEW.oss_states_json IS NOT NULL
  BEGIN
    UPDATE files SET oss_states_json = NULL
      WHERE scan_id = NEW.scan_id AND path = NEW.path;
  END`;

const HISTORY_SCHEMA: readonly string[] = [
  // request_json: immutable snapshot of the run's non-secret inputs; sensitive
  // inputs are covered by config_hash only. progress_json: stream keys and
  // numbers, never paths, excerpts or free text. stream_state_json: skipped
  // stream keys, NULL when there are none.
  `CREATE TABLE scans (
    id TEXT PRIMARY KEY,
    target_dir TEXT NOT NULL,
    head_sha TEXT,
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    status TEXT NOT NULL CHECK (status IN (
      'running', 'completed', 'stopped-manual', 'stopped-deadline', 'failed'
    )),
    streams_json TEXT NOT NULL,
    config_hash TEXT NOT NULL,
    reveal INTEGER NOT NULL DEFAULT 0,
    progress_done INTEGER NOT NULL DEFAULT 0,
    progress_total INTEGER NOT NULL DEFAULT 0,
    summary_json TEXT,
    request_json TEXT,
    manifest_complete INTEGER NOT NULL DEFAULT 0
      CHECK (manifest_complete IN (0, 1)),
    progress_json TEXT,
    stream_state_json TEXT
  )`,
  // error_code: the typed code behind an 'error' verdict. Some pi_* values
  // have no current writer; stored rows keep them readable.
  `CREATE TABLE files (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN (
      'flagged', 'clean', 'error', 'skipped'
    )),
    skip_reason TEXT,
    streams_json TEXT NOT NULL,
    error_code TEXT,
    pi_status TEXT CHECK (
      pi_status IS NULL OR pi_status IN (
        'checked', 'not-selected', 'error', 'technical-skip'
      )
    ),
    pi_reason TEXT CHECK (
      pi_reason IS NULL OR pi_reason IN (
        'full-mode', 'agw-oss-finding', 'laya-threshold',
        'first-phase-uncertain', 'pi-not-selected', 'pi-file-cap',
        'pi-disabled', 'file-excluded', 'detector-skip', 'scan-stopped',
        'pi-error', 'invalid-review-set'
      )
    ),
    pi_selection_reason TEXT CHECK (
      pi_selection_reason IS NULL OR pi_selection_reason IN (
        'full-mode', 'agw-oss-finding', 'laya-threshold',
        'first-phase-uncertain'
      )
    ),
    oss_states_json TEXT,
    PRIMARY KEY (scan_id, path)
  )`,
  CLEAR_TOOL_MARKS,
  // group_sha256 is the content version the finding was written under; it is
  // part of the key so a finding found again under changed bytes is not hidden.
  // stream_key names the stream run that wrote the row (NULL for scan runs);
  // superseded marks a row replaced by a later clean recheck. engines_json and
  // rule_ids_json are NULL when unknown.
  `CREATE TABLE findings (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    finding_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    severity TEXT NOT NULL,
    detector_ids_json TEXT NOT NULL,
    paths_json TEXT NOT NULL,
    excerpt_masked TEXT NOT NULL,
    span_json TEXT,
    confidence TEXT NOT NULL,
    detector_version TEXT NOT NULL,
    group_sha256 TEXT NOT NULL,
    engines_json TEXT,
    rule_ids_json TEXT,
    pi_reviews_json TEXT,
    stream_key TEXT,
    superseded INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (scan_id, finding_id, group_sha256)
  )`,
  // The resume ledger. resume_key is the orchestrator's resumeKey
  // (`sha256|detector`, or `path:<path>|detector` for path-only groups): a
  // stream is done only for a specific group. run_id attributes the key to a
  // scan_runs row so resume can scope keys to a matching run fingerprint.
  `CREATE TABLE groups_done (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    resume_key TEXT NOT NULL,
    run_id INTEGER,
    PRIMARY KEY (scan_id, resume_key)
  )`,
  "CREATE INDEX idx_findings_scan_kind ON findings (scan_id, kind)",
  "CREATE INDEX idx_findings_scan_severity ON findings (scan_id, severity)",
  "CREATE INDEX idx_findings_scan_group ON findings (scan_id, group_sha256)",
  "CREATE INDEX idx_files_scan_verdict ON files (scan_id, verdict)",
  // Per-run metadata of scans and add-stream jobs.
  `CREATE TABLE scan_runs (
    id INTEGER PRIMARY KEY,
    scan_id TEXT NOT NULL REFERENCES scans(id),
    kind TEXT NOT NULL CHECK (kind IN ('scan', 'stream')),
    detector_id TEXT,
    detector_fp TEXT,
    input_fp TEXT,
    status TEXT NOT NULL CHECK (status IN (
      'running', 'completed', 'stopped-manual', 'stopped-deadline', 'failed'
    )),
    started_at INTEGER NOT NULL,
    finished_at INTEGER,
    done_at_start INTEGER NOT NULL DEFAULT 0,
    done_at_end INTEGER,
    detail_json TEXT
  )`,
  "CREATE INDEX idx_scan_runs_scan ON scan_runs (scan_id)",
  "CREATE INDEX idx_groups_done_scan_run ON groups_done (scan_id, run_id)",
  // Judge overlay, applied only while input_hash and judge_fp still match.
  `CREATE TABLE judgments (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    finding_id TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    judge_fp TEXT NOT NULL,
    confidence TEXT NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
    PRIMARY KEY (scan_id, finding_id)
  )`,
  // Singleton ownership row: one atomic UPSERT acquires or steals it, and
  // every fenced write conditions on owner_token.
  `CREATE TABLE run_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner_token TEXT NOT NULL,
    pid INTEGER NOT NULL,
    scan_id TEXT NOT NULL,
    heartbeat_at INTEGER NOT NULL,
    stop_requested INTEGER NOT NULL DEFAULT 0
  )`,
  // The manifest is the pre-dispatch target snapshot, kept apart from `files`
  // so paths not yet dispatched get no verdict row.
  `CREATE TABLE scan_manifest (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    path TEXT NOT NULL,
    mode INTEGER NOT NULL,
    sha256 TEXT CHECK (
      sha256 IS NULL OR
      (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')
    ),
    PRIMARY KEY (scan_id, path)
  )`,
  // Not written or read by current code (ADR 0009); stored rows are kept.
  `CREATE TABLE laya_assessments (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    group_sha256 TEXT NOT NULL,
    paths_json TEXT NOT NULL,
    assessment_json TEXT NOT NULL,
    PRIMARY KEY (scan_id, group_sha256)
  )`,
  "CREATE INDEX idx_laya_assessments_scan ON laya_assessments (scan_id)",
  `CREATE TABLE queued_scans (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id TEXT NOT NULL UNIQUE,
    enqueued_at INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued','started','cancelled','failed')),
    request_json TEXT,
    scan_id TEXT UNIQUE,
    error_code TEXT CHECK (error_code IN ('deadline-past','queue-request-invalid','preflight-failed')),
    CHECK ((state = 'queued' AND request_json IS NOT NULL) OR
           (state != 'queued' AND request_json IS NULL))
  )`,
];

const hasToolColumn = (db: DatabaseSync): boolean =>
  db.prepare("SELECT 1 FROM pragma_table_info('files') WHERE name = 'oss_states_json'").get() !==
  undefined;

/** Extend an earlier v12 file without rewriting any stored results. */
export const ensureToolColumn = (db: DatabaseSync): void => {
  if (
    hasToolColumn(db) &&
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = 'clear_oss_states'")
      .get() !== undefined
  )
    return;
  inWriteTransaction(db, () => {
    if (!hasToolColumn(db)) db.exec("ALTER TABLE files ADD COLUMN oss_states_json TEXT");
    db.exec(CLEAR_TOOL_MARKS);
  });
};

export const readSchemaVersion = (db: DatabaseSync): number => {
  const value = db.prepare("PRAGMA user_version").get()?.user_version;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new TypeError("history: cannot read PRAGMA user_version");
  }
  return value;
};

export const unsupportedSchema = (version: number): Error =>
  new Error(`history: schema v${String(version)} is unsupported; no changes made`);

/** Creates the schema and its version stamp in a new database. The version is
 * read again under the write lock: another process may have created the schema
 * since the preflight. */
export const createHistorySchema = (db: DatabaseSync): void => {
  inWriteTransaction(db, () => {
    const version = readSchemaVersion(db);
    if (version === HISTORY_SCHEMA_VERSION) return;
    if (version !== 0) throw unsupportedSchema(version);
    HISTORY_SCHEMA.forEach((statement) => {
      db.exec(statement);
    });
    // PRAGMA cannot take a bound parameter; the version is a constant.
    db.exec(`PRAGMA user_version = ${String(HISTORY_SCHEMA_VERSION)}`);
  });
};
