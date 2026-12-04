// Prepared statements behind createScanRuns, grouped by the lifecycle
// they serve: run rows, crash-recovery companions, scan bookkeeping.
// Grouping keeps each prepare block readable; scan-runs.ts flattens
// them into one statements record. The method option shapes shared by
// the write/query sides live here too — they are part of the module's
// contract, like the statements record.

import type { DatabaseSync } from "node:sqlite";

import type { DetectorId } from "@codescan/core";

import type { ScanFinishStatus, ScanRequestSnapshot } from "./history-store.js";

/** detail_json patch stamped on run rows closed by crash recovery. */
export const INTERRUPTED_DETAIL_JSON = JSON.stringify({
  interrupted: "owner-lease-stale",
});

export interface ResumeScanOpts {
  readonly startedAt?: number;
  readonly owner?: string;
  /** Versioned pass after an incompatible resume: the scan moves to the
   * new fingerprint and request snapshot; earlier runs, keys and result
   * rows keep theirs. */
  readonly rebase?: {
    readonly configHash: string;
    readonly request: ScanRequestSnapshot;
  };
}

export interface OpenStreamRunOpts {
  readonly owner?: string;
  readonly startedAt?: number;
  readonly doneAtStart?: number;
  readonly detail?: unknown;
}

export interface FinishScanRunOpts {
  readonly status: ScanFinishStatus;
  readonly finishedAt?: number;
  readonly doneAtEnd?: number;
  readonly owner?: string;
  readonly detail?: unknown;
  readonly markStream?: DetectorId;
}

export interface FinishScanOpts {
  readonly owner?: string;
  readonly runDetail?: unknown;
}

/** Every prepared statement createScanRuns' methods close over. */
export type ScanRunStatements = Readonly<
  ReturnType<typeof prepareScanRunStatements>
>;

const prepareRunRows = (db: DatabaseSync) => ({
  insertRun: db.prepare(
    `INSERT INTO scan_runs (scan_id, kind, detector_id, detector_fp,
       input_fp, status, started_at, finished_at, done_at_start,
       done_at_end, detail_json)
     VALUES (?, ?, ?, ?, ?, 'running', ?, NULL, ?, NULL, ?)`,
  ),
  runsOfScan: db.prepare(
    `SELECT id, scan_id, kind, detector_id, detector_fp, input_fp,
       status, started_at, finished_at, done_at_start, done_at_end,
       detail_json
     FROM scan_runs WHERE scan_id = ? ORDER BY id`,
  ),
  runById: db.prepare("SELECT id, scan_id, status FROM scan_runs WHERE id = ?"),
  closeRun: db.prepare(
    `UPDATE scan_runs SET status = ?, finished_at = ?, done_at_end = ?,
       detail_json = json_patch(COALESCE(detail_json, '{}'), ?)
     WHERE id = ?`,
  ),
});

const prepareRecovery = (db: DatabaseSync) => ({
  // resumeScan's crash-recovery companion: a still-open run under a lease
  // the caller just proved it owns is crash residue — the lock is held
  // for a run's whole lifetime, so no live writer can be behind it.
  // Close every open run of the scan as failed with the takeover reason.
  closeInterrupted: db.prepare(
    `UPDATE scan_runs SET status = 'failed', finished_at = ?,
       detail_json = json_patch(COALESCE(detail_json, '{}'), ?)
     WHERE scan_id = ? AND finished_at IS NULL`,
  ),
  // finishScan's companion: close the scan's latest still-open kind='scan'
  // run with the scan's terminal status and its final progress counter.
  closeScanRun: db.prepare(
    `UPDATE scan_runs SET status = ?, finished_at = ?,
       done_at_end = (SELECT progress_done FROM scans WHERE id = ?),
       detail_json = json_patch(COALESCE(detail_json, '{}'), ?)
     WHERE id = (
       SELECT id FROM scan_runs
       WHERE scan_id = ? AND kind = 'scan' AND finished_at IS NULL
       ORDER BY id DESC LIMIT 1
     )`,
  ),
  // Keys a matching-fingerprint run completed for this streamKey. The
  // '|'+streamKey suffix is matched positionally (substr, not LIKE) so a
  // streamKey like 'oss' can never swallow 'oss:fio' keys. kind='scan'
  // runs qualify on input_fp alone — their detector set is fingerprinted
  // through request_json.detectors, gated by the caller before this
  // read; 'stream' runs must match streamKey and (when given)
  // detectorFp. run_id IS NULL rows (legacy/unfenced) never join.
  keysForStream: db.prepare(
    `SELECT g.resume_key FROM groups_done g
     JOIN scan_runs r ON r.id = g.run_id
     WHERE g.scan_id = ?
       AND r.input_fp = ?
       AND substr(g.resume_key, -length(?) - 1) = '|' || ?
       AND (r.kind = 'scan' OR r.detector_id = ?)
       AND (? IS NULL OR r.kind = 'scan' OR r.detector_fp = ?)`,
  ),
});

const prepareStoredResultReads = (db: DatabaseSync) => ({
  // A verified base scan and derived subset have distinct identities.
  // Only scan rows use the verified base; stream rows stay exact.
  keysForStoredResults: db.prepare(
    `SELECT g.resume_key FROM groups_done g
     JOIN scan_runs r ON r.id = g.run_id
     WHERE g.scan_id = ?
       AND ((r.kind = 'scan' AND r.input_fp = ?)
         OR (r.kind = 'stream' AND r.input_fp = ? AND r.detector_id = ?))
       AND substr(g.resume_key, -length(?) - 1) = '|' || ?
       AND (? IS NULL OR r.kind = 'scan' OR r.detector_fp = ?)`,
  ),
  // Findings are consolidated by scan+content without per-row provenance.
  // A prior run of this stream under different inputs/version can have
  // contributed stale findings even if groups_done now points at the
  // latest run. Legacy unfenced keys also make a clean restore ambiguous.
  ambiguousResultProvenance: db.prepare(
    `SELECT 1 WHERE EXISTS (
       SELECT 1 FROM scan_runs r WHERE r.scan_id = ? AND (
         (r.kind = 'scan' AND r.input_fp IS NOT ?)
         OR (r.kind = 'stream' AND r.detector_id = ? AND
           (r.input_fp IS NOT ? OR ? IS NULL OR r.detector_fp IS NOT ?))
       )
     ) OR EXISTS (
       SELECT 1 FROM groups_done g
       WHERE g.scan_id = ? AND g.resume_key = ? AND g.run_id IS NULL
     )
     LIMIT 1`,
  ),
});

const prepareFindings = (db: DatabaseSync) => ({
  // storedResultsForStream's finding fetch: same column tuple as the
  // scan-wide findingRows read (findingFromRow's contract), scoped to
  // one content version. Resume keys carry the group sha as their
  // `<sha>|<streamKey>` head.
  findingsForGroupSha: db.prepare(
    `SELECT finding_id, kind, severity, detector_ids_json, paths_json,
       excerpt_masked, span_json, confidence, detector_version,
       engines_json, rule_ids_json, pi_reviews_json
     FROM findings WHERE scan_id = ? AND group_sha256 = ? AND superseded = 0`,
  ),
});

const prepareScanRows = (db: DatabaseSync) => ({
  // resumeScan's reopen: flips the row back to running and replaces the
  // finished run's terminal summary with the retained fragment the
  // caller computed (validated usage only) — stale totals cannot
  // resurface while the resumed run is live (CS-AUD-40).
  // stream_state_json is deliberately untouched (unlike progress_json):
  // an ordinary resume keeps skipping those streams until finish-skipped.
  reopenScan: db.prepare(
    `UPDATE scans SET status = 'running', finished_at = NULL,
       summary_json = ?, progress_json = NULL WHERE id = ?`,
  ),
  streamsOfScan: db.prepare("SELECT streams_json FROM scans WHERE id = ?"),
  setStreams: db.prepare("UPDATE scans SET streams_json = ? WHERE id = ?"),
  setStreamState: db.prepare(
    "UPDATE scans SET stream_state_json = ? WHERE id = ?",
  ),
  setSummary: db.prepare("UPDATE scans SET summary_json = ? WHERE id = ?"),
  finishScanStmt: db.prepare(
    "UPDATE scans SET status = ?, finished_at = ?, summary_json = ? WHERE id = ?",
  ),
  setProgress: db.prepare(
    `UPDATE scans SET progress_done = ?, progress_total = ?, progress_json = ? WHERE id = ?
       AND ((? IS NULL AND NOT EXISTS (SELECT 1 FROM run_lock WHERE id = 1))
         OR (? IS NOT NULL AND EXISTS (
         SELECT 1 FROM run_lock WHERE owner_token = ? AND scan_id = ?
       )))`,
  ),
});

/** All statements createScanRuns' methods close over. */
export const prepareScanRunStatements = (db: DatabaseSync) =>
  ({
    ...prepareRunRows(db),
    ...prepareRecovery(db),
    ...prepareStoredResultReads(db),
    ...prepareFindings(db),
    ...prepareScanRows(db),
  }) as const;

interface InsertRunOpts {
  readonly streamKey?: string;
  readonly detectorFp?: string;
  readonly inputFp?: string;
  readonly detail?: unknown;
}

/** insertRun's call shape: one scan_runs row, 'running', opened at
 * startedAt with done_at_start carried over on resume. */
export const insertScanRun = (
  stmts: ScanRunStatements,
  scanId: string,
  kind: "scan" | "stream",
  startedAt: number,
  doneAtStart: number,
  opts: InsertRunOpts,
): number =>
  Number(
    stmts.insertRun.run(
      scanId,
      kind,
      opts.streamKey ?? null,
      opts.detectorFp ?? null,
      opts.inputFp ?? null,
      startedAt,
      doneAtStart,
      opts.detail === undefined ? null : JSON.stringify(opts.detail),
    ).lastInsertRowid,
  );
