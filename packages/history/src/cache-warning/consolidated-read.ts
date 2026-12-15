// Consolidated reads + the judge overlay (spec dashboard-history).
// A finding is "live" on a path while files.sha256 still equals the
// finding's group_sha256 — per-path, so a duplicate-group finding whose
// bytes diverged on one path stays attributed to the unchanged siblings
// (F1). Rows never leave the findings table: superseded and
// 'legacy:unknown' versions are audit data, excluded here only.

import type { DatabaseSync } from "node:sqlite";

import type { Finding } from "@codescan/core";

import { findingFromRow } from "../history-contract/history-finding-rows.js";
import { consolidatedFileFromRow } from "../history-contract/history-rows.js";
import { judgmentFromRow } from "../history-contract/history-run-rows.js";
import type { ConsolidatedFileRow, JudgmentRecord } from "../history-contract/history-store.js";

// The live-paths join: a finding row joins a files row only where the
// path's CURRENT sha equals the finding's group version. Stored rows stamped
// 'legacy:unknown' (content version not known) can never match — no files row
// carries that marker — so they stay out of the consolidated view.
const LIVE_PATH_JOIN = `
  FROM json_each(f.paths_json) AS p
  JOIN files AS fl ON fl.scan_id = f.scan_id
    AND fl.path = p.value AND fl.sha256 = f.group_sha256
    AND f.superseded = 0`;

const prepareFindingViews = (db: DatabaseSync) => ({
  liveFindings: db.prepare(
    `SELECT f.finding_id, f.kind, f.severity, f.detector_ids_json,
       f.paths_json, f.excerpt_masked, f.span_json, f.confidence,
       f.detector_version, f.engines_json, f.rule_ids_json,
       f.pi_reviews_json, (
         SELECT json_group_array(p.value)
         ${LIVE_PATH_JOIN}
       ) AS live_paths
     FROM findings AS f
     WHERE f.scan_id = ? AND EXISTS (
       SELECT 1 ${LIVE_PATH_JOIN}
     )
     ORDER BY f.finding_id`,
  ),
  staleCount: db.prepare(
    `SELECT COUNT(*) AS n FROM findings AS f
     WHERE f.scan_id = ? AND NOT EXISTS (
       SELECT 1 ${LIVE_PATH_JOIN}
     )`,
  ),
});

const prepareRowViews = (db: DatabaseSync) => ({
  filesWithFindings: db.prepare(
    `SELECT fl.path, fl.sha256, fl.verdict, fl.skip_reason, fl.error_code,
       fl.streams_json, fl.pi_status, fl.pi_reason, fl.pi_selection_reason, (
         SELECT json_group_array(f.finding_id)
         FROM findings AS f, json_each(f.paths_json) AS p
         WHERE f.scan_id = fl.scan_id AND p.value = fl.path
           AND f.group_sha256 = fl.sha256 AND f.superseded = 0
       ) AS finding_ids
     FROM files AS fl WHERE fl.scan_id = ? ORDER BY fl.path`,
  ),
  judgmentRows: db.prepare(
    `SELECT finding_id, input_hash, judge_fp, confidence
     FROM judgments WHERE scan_id = ?`,
  ),
});

export const createConsolidatedRead = (
  db: DatabaseSync,
): {
  readonly consolidatedFindings: (scanId: string) => readonly Finding[];
  readonly consolidatedFiles: (scanId: string) => readonly ConsolidatedFileRow[];
  readonly staleFindingsCount: (scanId: string) => number;
  readonly judgments: (scanId: string) => ReadonlyMap<string, JudgmentRecord>;
} => {
  const { liveFindings, staleCount } = prepareFindingViews(db);
  const { filesWithFindings, judgmentRows } = prepareRowViews(db);

  return {
    consolidatedFindings: (scanId: string): readonly Finding[] =>
      liveFindings.all(scanId).map((row) => {
        const finding = findingFromRow(row);
        const live = JSON.parse(String(row.live_paths)) as string[];
        return { ...finding, paths: live };
      }),
    consolidatedFiles: (scanId: string): readonly ConsolidatedFileRow[] =>
      filesWithFindings.all(scanId).map(consolidatedFileFromRow),
    staleFindingsCount: (scanId: string): number => Number(staleCount.get(scanId)?.n ?? 0),
    judgments: (scanId: string): ReadonlyMap<string, JudgmentRecord> =>
      new Map(judgmentRows.all(scanId).map(judgmentFromRow)),
  };
};
