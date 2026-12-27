// Prepared statements behind createFileWrites, grouped by the table
// they write: findings upsert + coverage probe, file rows, run
// bookkeeping. file-writes.ts flattens them into one record.

import type { DatabaseSync } from "node:sqlite";

import { FINDING_ENGINE_IDS, FINDING_RULE_IDS } from "@codescan/core";

// Write-side allowlists come from the shared constants — the read-side
// decoder validates against the same lists, so a new id is kept by the
// conflict-merge here instead of being filtered out by a stale literal.
// Package constants only — never user input in SQL text.
const sqlInList = (ids: readonly string[]): string => ids.map((id) => `'${id}'`).join(", ");

const ENGINE_ID_LIST = sqlInList(FINDING_ENGINE_IDS);
const RULE_ID_LIST = sqlInList(FINDING_RULE_IDS);

/** Every prepared statement createFileWrites' methods close over. */
export type FileWriteStatements = Readonly<ReturnType<typeof prepareFileWriteStatements>>;

// Separate OSS substreams can share a stable finding id; union their safe engines.
const INSERT_FINDING_SQL = `INSERT INTO findings (scan_id, finding_id, kind, severity,
       detector_ids_json, paths_json, excerpt_masked, span_json,
       confidence, detector_version, group_sha256, engines_json, rule_ids_json,
       pi_reviews_json, stream_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (scan_id, finding_id, group_sha256) DO UPDATE SET
       paths_json = excluded.paths_json,
       severity = CASE
         WHEN excluded.severity = 'high'
           OR (excluded.severity = 'medium' AND findings.severity = 'low')
         THEN excluded.severity ELSE findings.severity END,
       confidence = CASE
         WHEN excluded.confidence = 'high'
           OR (excluded.confidence = 'medium' AND findings.confidence = 'low')
         THEN excluded.confidence ELSE findings.confidence END,
       span_json = CASE
         WHEN findings.span_json IS NULL THEN excluded.span_json
         WHEN excluded.span_json IS NULL THEN findings.span_json
         ELSE json_object(
           'startLine', MIN(json_extract(findings.span_json, '$.startLine'),
             json_extract(excluded.span_json, '$.startLine')),
           'endLine', MAX(json_extract(findings.span_json, '$.endLine'),
             json_extract(excluded.span_json, '$.endLine'))
         ) END,
       engines_json = (
         SELECT CASE WHEN COUNT(*) = 0 THEN NULL
           ELSE json_group_array(engine) END
         FROM (
           SELECT engine FROM (
             SELECT value AS engine FROM json_each(
               CASE WHEN json_valid(findings.engines_json)
                 THEN COALESCE(findings.engines_json, '[]') ELSE '[]' END
             ) WHERE value IN (${ENGINE_ID_LIST})
             UNION
             SELECT value AS engine FROM json_each(
               CASE WHEN json_valid(excluded.engines_json)
                 THEN COALESCE(excluded.engines_json, '[]') ELSE '[]' END
             ) WHERE value IN (${ENGINE_ID_LIST})
           ) ORDER BY engine
         )
       ),
       rule_ids_json = (
         SELECT CASE WHEN COUNT(*) = 0 THEN NULL
           ELSE json_group_array(rule_id) END
         FROM (
           SELECT rule_id FROM (
             SELECT value AS rule_id FROM json_each(
               CASE WHEN json_valid(findings.rule_ids_json)
                 THEN COALESCE(findings.rule_ids_json, '[]') ELSE '[]' END
             ) WHERE value IN (${RULE_ID_LIST})
             UNION
             SELECT value AS rule_id FROM json_each(
               CASE WHEN json_valid(excluded.rule_ids_json)
                 THEN COALESCE(excluded.rule_ids_json, '[]') ELSE '[]' END
             ) WHERE value IN (${RULE_ID_LIST})
           ) ORDER BY rule_id
         )
       ),
       pi_reviews_json = COALESCE(
         excluded.pi_reviews_json, findings.pi_reviews_json
       ),
       superseded = 0`;

// "Findings cover this path under this content version": consulted
// before a row may converge to clean/skipped — a prior 'error' row can
// sit on stored findings, and a replay of the same group sha must keep
// the flag. Version-scoped: findings of a superseded group sha must
// NOT hold the row flagged once the bytes changed.
const PATH_FLAGGED_SQL = `SELECT EXISTS (
    SELECT 1 FROM findings, json_each(findings.paths_json)
    WHERE findings.scan_id = ? AND json_each.value = ?
      AND findings.group_sha256 = ? AND findings.superseded = 0
  ) AS has`;

// A clean recheck of one stream on one content version supersedes that
// stream's earlier rows. Stream-run rows match by exact stream_key; scan-run
// rows (NULL key) by their single detector id and unambiguous engine for
// an OSS subset. Unknown/mixed engines require a full OSS recheck.
// Other streams' rows are untouched. RETURNING gives the affected paths.
const SUPERSEDE_SQL = `UPDATE findings SET superseded = 1
  WHERE scan_id = ? AND group_sha256 = ? AND superseded = 0
    AND (? IS NULL OR paths_json = ?) AND (
    stream_key = ? OR (stream_key IS NULL AND detector_ids_json = ? AND (
      ? IS NULL OR CASE WHEN json_valid(engines_json) THEN
        json_array_length(engines_json) = 1 AND json_extract(engines_json, '$[0]') = ?
      ELSE 0 END
    ))
  )
  RETURNING paths_json`;

// A group may emit again on resume when another stream checks it:
// recordGroup merges per-stream outcomes and recomputes the verdict,
// so the row converges to the merged truth instead of keeping the
// first emission's outcome. Replays rewrite identical values — the
// upsert is idempotent. sha256 is latest-wins: the row tracks the
// path's current content version and stale findings fall out of the
// consolidated view by version mismatch.
const UPSERT_FILE_SQL = `INSERT INTO files (scan_id, path, sha256, verdict, skip_reason,
       error_code, streams_json, pi_status, pi_reason, pi_selection_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (scan_id, path) DO UPDATE SET
       sha256 = excluded.sha256,
       verdict = excluded.verdict,
       skip_reason = excluded.skip_reason,
       error_code = excluded.error_code,
       streams_json = excluded.streams_json,
       oss_states_json = NULL,
       pi_status = excluded.pi_status,
       pi_reason = excluded.pi_reason,
       pi_selection_reason = excluded.pi_selection_reason`;

const prepareFindings = (db: DatabaseSync) => ({
  insertFinding: db.prepare(INSERT_FINDING_SQL),
  runStreamKey: db.prepare("SELECT detector_id FROM scan_runs WHERE id = ? AND kind = 'stream'"),
  supersedeFindings: db.prepare(SUPERSEDE_SQL),
  pathFlagged: db.prepare(PATH_FLAGGED_SQL),
});

const prepareFileRows = (db: DatabaseSync) => ({
  fileByPath: db.prepare(
    `SELECT path, sha256, verdict, skip_reason, error_code, streams_json, oss_states_json,
       pi_status, pi_reason, pi_selection_reason
     FROM files WHERE scan_id = ? AND path = ?`,
  ),
  upsertFile: db.prepare(UPSERT_FILE_SQL),
  setToolMarks: db.prepare("UPDATE files SET oss_states_json = ? WHERE scan_id = ? AND path = ?"),
  // Stored paths missing from the current index: the new stream cannot
  // check them, so the merge records "skipped" per path. Verdict stays —
  // coverage bookkeeping only.
  markSkipped: db.prepare(
    `UPDATE files SET
       streams_json = json_patch(streams_json, json_object(?, 'skipped'))
     WHERE scan_id = ? AND path = ?`,
  ),
});

const prepareRunRows = (db: DatabaseSync) => ({
  // Older writers could leave the key behind after a failed recheck.
  // Only the latest run that could have checked this tool can prove it.
  currentToolKey: db.prepare(
    `SELECT 1 FROM groups_done g
     WHERE g.scan_id = ? AND g.resume_key IN (?, ?)
       AND g.run_id = (
         SELECT MAX(id) FROM scan_runs
         WHERE scan_id = g.scan_id AND (kind = 'scan' OR detector_id IN ('oss', ?))
       )`,
  ),
  // run_id attributes the key to the run that last completed it —
  // completedKeysForStream filters on the run's fingerprint.
  insertDone: db.prepare(
    `INSERT INTO groups_done (scan_id, resume_key, run_id)
     VALUES (?, ?, ?)
     ON CONFLICT (scan_id, resume_key) DO UPDATE SET
       run_id = excluded.run_id`,
  ),
  deleteOtherResumeKeysForGroup: db.prepare(
    `DELETE FROM groups_done
     WHERE scan_id = ?
       AND resume_key >= ? COLLATE BINARY
       AND resume_key < ? COLLATE BINARY
       AND substr(resume_key, -length(?) - 1) = '|' || ?
       AND resume_key <> ?`,
  ),
  activeRunById: db.prepare("SELECT scan_id, status, detector_id FROM scan_runs WHERE id = ?"),
});

/** All statements createFileWrites' methods close over. */
export const prepareFileWriteStatements = (db: DatabaseSync) =>
  ({
    ...prepareFindings(db),
    ...prepareFileRows(db),
    ...prepareRunRows(db),
  }) as const;
