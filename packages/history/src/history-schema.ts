// Schema versioning for the central history database. Incremental DDL is
// used to build a fresh database, and after the explicitly authorized
// default-v6 reset. openHistory rejects other stored legacy versions
// before any writable open or permission change.

import type { DatabaseSync } from "node:sqlite";

import {
  ADD_PI_REASON,
  ADD_PI_SELECTION_REASON,
  GATEWAY_HISTORY_MIGRATION,
} from "./gateway-history-schema.js";
import { QUEUED_SCANS_SCHEMA } from "./queued-scan-schema.js";
import { rollbackQuietly } from "./rollback-quietly.js";

export const HISTORY_SCHEMA_VERSION = 12;

/**
 * v1 — the incremental-write schema. `groups_done` is the resume ledger:
 * it stores the orchestrator's resumeKey strings (`sha256|detector` for
 * content groups, `path:<path>|detector` for path-only pseudo-groups —
 * see core scan-progress.resumeKey), not bare detector ids, because a
 * stream counts as done only for a specific group.
 */
const V1: readonly string[] = [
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
    summary_json TEXT
  )`,
  `CREATE TABLE files (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN (
      'flagged', 'clean', 'error', 'skipped'
    )),
    skip_reason TEXT,
    streams_json TEXT NOT NULL,
    PRIMARY KEY (scan_id, path)
  )`,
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
    PRIMARY KEY (scan_id, finding_id)
  )`,
  `CREATE TABLE groups_done (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    resume_key TEXT NOT NULL,
    PRIMARY KEY (scan_id, resume_key)
  )`,
  `CREATE INDEX idx_findings_scan_kind ON findings (scan_id, kind)`,
  `CREATE INDEX idx_findings_scan_severity ON findings (scan_id, severity)`,
  `CREATE INDEX idx_files_scan_verdict ON files (scan_id, verdict)`,
];

/**
 * v2 — `files.error_code` preserves the typed error code of an
 * `error` verdict: a detector's sanitized code (GroupScan.errorCode) or
 * a read-phase FileSourceError code (file-stat-failed/file-read-failed).
 * Read-phase rejects land in `files` via recordReadVerdicts — they never
 * formed a group, so without this column their error detail was lost.
 */
const V2: readonly string[] = ["ALTER TABLE files ADD COLUMN error_code TEXT"];

/**
 * v3 — the run-ownership and content-versioning schema (spec
 * dashboard-history, plan C1–C3):
 *
 * - `scans.request_json` — immutable snapshot of the run's NON-SECRET
 *   inputs (streams/ossTools/judge/detectors@version/deadline); sensitive
 *   inputs are covered by config_hash only. NULL on v1/v2 rows — they are
 *   not resumable.
 * - `findings.group_sha256` — the content version the finding was written
 *   under; the PK gains it so `INSERT OR IGNORE` cannot hide a re-found
 *   finding under changed bytes. The backfill is deliberately strict: a
 *   legacy finding gets a real group sha ONLY when every path in
 *   paths_json exists in `files` of the same scan with one shared
 *   nonempty sha256 — otherwise it is stamped 'legacy:unknown' and stays
 *   out of consolidated reads (no files row ever carries that marker).
 * - `groups_done.run_id` — which scan_runs row completed the key, so
 *   resume can scope keys to a matching run fingerprint. NULL on legacy
 *   keys (unattributed — they keep working via completedKeys).
 * - `scan_runs` — per-run metadata for scans and add-stream jobs
 *   (fingerprints, done-counters, non-secret detail).
 * - `run_lock` — singleton ownership row: one atomic UPSERT acquires or
 *   steals; every fenced write conditions on owner_token.
 * - `judgments` — judge overlay results keyed by the fused finding id,
 *   applied only when input_hash and judge_fp still match.
 */
const V3: readonly string[] = [
  "ALTER TABLE scans ADD COLUMN request_json TEXT",
  "ALTER TABLE groups_done ADD COLUMN run_id INTEGER",
  `CREATE TABLE findings_v3 (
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
    PRIMARY KEY (scan_id, finding_id, group_sha256)
  )`,
  // The aggregate subquery yields the shared sha only when every
  // paths_json entry resolves to a files row of this scan and all of
  // them agree on one nonempty sha256; any other shape collapses to no
  // row and COALESCE stamps 'legacy:unknown'.
  `INSERT INTO findings_v3 (
    scan_id, finding_id, kind, severity, detector_ids_json, paths_json,
    excerpt_masked, span_json, confidence, detector_version, group_sha256
  )
  SELECT
    f0.scan_id, f0.finding_id, f0.kind, f0.severity, f0.detector_ids_json,
    f0.paths_json, f0.excerpt_masked, f0.span_json, f0.confidence,
    f0.detector_version,
    COALESCE((
      SELECT MIN(fl.sha256)
      FROM json_each(f0.paths_json) AS p
      JOIN files AS fl
        ON fl.scan_id = f0.scan_id AND fl.path = p.value
      HAVING COUNT(*) > 0
         AND COUNT(*) = json_array_length(f0.paths_json)
         AND MIN(fl.sha256) = MAX(fl.sha256)
         AND MIN(fl.sha256) <> ''
    ), 'legacy:unknown')
  FROM findings AS f0`,
  "DROP TABLE findings",
  "ALTER TABLE findings_v3 RENAME TO findings",
  "CREATE INDEX idx_findings_scan_kind ON findings (scan_id, kind)",
  "CREATE INDEX idx_findings_scan_severity ON findings (scan_id, severity)",
  "CREATE INDEX idx_findings_scan_group ON findings (scan_id, group_sha256)",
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
  `CREATE TABLE judgments (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    finding_id TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    judge_fp TEXT NOT NULL,
    confidence TEXT NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
    PRIMARY KEY (scan_id, finding_id)
  )`,
  `CREATE TABLE run_lock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner_token TEXT NOT NULL,
    pid INTEGER NOT NULL,
    scan_id TEXT NOT NULL,
    heartbeat_at INTEGER NOT NULL,
    stop_requested INTEGER NOT NULL DEFAULT 0
  )`,
];

/**
 * v4 — immutable pre-dispatch target snapshot (spec dashboard-history).
 * `manifest_complete` distinguishes a complete empty tree from a legacy
 * scan that has no original path inventory. Hashes are filled later as
 * reads observe file contents; the separate table avoids creating fake
 * `files` verdict rows for paths not yet dispatched.
 */
const V4: readonly string[] = [
  `ALTER TABLE scans ADD COLUMN manifest_complete INTEGER NOT NULL DEFAULT 0
     CHECK (manifest_complete IN (0, 1))`,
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
];

/** v5 — per-finding safe engine identity; NULL is unknown for legacy rows. */
const V5: readonly string[] = [
  "ALTER TABLE findings ADD COLUMN engines_json TEXT",
];

/** v6 — allowlisted rule IDs are kept as a set so conflicts stay absent. */
const V6: readonly string[] = [
  "ALTER TABLE findings ADD COLUMN rule_ids_json TEXT",
];

/** v7 — C8 triage evidence. The owner-approved MVP reset drops the exact
 * CodeScanner default v6 database before this schema is applied; no v6
 * rows are transformed or claimed compatible. Never edited: the Laya and
 * triage values below (`laya_assessments`, `laya-threshold`, `not-selected`)
 * stay valid for stored rows, but nothing writes them since ADR 0009. */
const V7: readonly string[] = [
  `ALTER TABLE files ADD COLUMN pi_status TEXT CHECK (
    pi_status IS NULL OR pi_status IN (
      'checked', 'not-selected', 'error', 'technical-skip'
    )
  )`,
  ADD_PI_REASON,
  ADD_PI_SELECTION_REASON,
  "ALTER TABLE findings ADD COLUMN pi_reviews_json TEXT",
  `CREATE TABLE laya_assessments (
    scan_id TEXT NOT NULL REFERENCES scans(id),
    group_sha256 TEXT NOT NULL,
    paths_json TEXT NOT NULL,
    assessment_json TEXT NOT NULL,
    PRIMARY KEY (scan_id, group_sha256)
  )`,
  "CREATE INDEX idx_laya_assessments_scan ON laya_assessments (scan_id)",
];

/** v8 — finding provenance. `stream_key` is the exact stream of the
 * stream run that wrote the row (NULL for scan runs: the single detector
 * id then identifies it); `superseded` marks a row a later clean recheck
 * of the same stream and content replaced. Rows are never deleted. */
const V8: readonly string[] = [
  "ALTER TABLE findings ADD COLUMN stream_key TEXT",
  "ALTER TABLE findings ADD COLUMN superseded INTEGER NOT NULL DEFAULT 0",
];

/** v9 — live per-stream progress snapshot. `progress_json` holds
 * `{"perStream": {<stream>: {checked, skipped, errors}}, "streamActivity":
 * {<stream>: <epoch ms>}}` — stream keys and numbers only, never paths,
 * excerpts or free text (spec dashboard-history). Nullable: rows written
 * before v9 read as "no snapshot". */
const V9: readonly string[] = [
  "ALTER TABLE scans ADD COLUMN progress_json TEXT",
];

const MIGRATIONS: readonly (readonly string[])[] = [
  V1,
  V2,
  V3,
  V4,
  V5,
  V6,
  V7,
  V8,
  V9,
  // v10 preserves skipped stream keys only; empty state is NULL.
  ["ALTER TABLE scans ADD COLUMN stream_state_json TEXT"],
  QUEUED_SCANS_SCHEMA,
  GATEWAY_HISTORY_MIGRATION,
];

const userVersion = (db: DatabaseSync): number => {
  const value = db.prepare("PRAGMA user_version").get()?.user_version;
  // A negative stamp (a corrupted or hand-crafted file) would make
  // MIGRATIONS.slice(current, …) count from the end of the list and apply the
  // wrong migrations silently, so the lower bound is part of the check.
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new TypeError("history: cannot read PRAGMA user_version");
  }
  return value;
};

const applyMigrations = (
  db: DatabaseSync,
  current: number,
  targetVersion: number,
): void => {
  for (const [index, statements] of MIGRATIONS.slice(
    current,
    targetVersion,
  ).entries()) {
    for (const statement of statements) db.exec(statement);
    // PRAGMA cannot take a bound parameter; the version is an integer
    // computed here, never user input.
    db.exec(`PRAGMA user_version = ${current + index + 1}`);
  }
};

/** Applies pending migrations. A database stamped newer than this build
 * knows is rejected — silently continuing would corrupt a future schema. */
export const migrateHistorySchema = (
  db: DatabaseSync,
  targetVersion = HISTORY_SCHEMA_VERSION,
): void => {
  const current = userVersion(db);
  if (
    !Number.isInteger(targetVersion) ||
    targetVersion < 0 ||
    targetVersion > HISTORY_SCHEMA_VERSION
  ) {
    throw new RangeError("history: invalid schema target version");
  }
  if (current > targetVersion) {
    throw new Error(
      `history: database schema v${current} is newer than supported v${targetVersion}`,
    );
  }
  if (current === targetVersion) return;
  // A caller-owned transaction (v6 reset + latest creation) stays atomic.
  const ownsTransaction = !db.isTransaction;
  if (ownsTransaction) db.exec("BEGIN");
  try {
    applyMigrations(db, current, targetVersion);
    if (ownsTransaction) db.exec("COMMIT");
  } catch (error) {
    if (ownsTransaction) rollbackQuietly(db, error);
    throw error;
  }
};
