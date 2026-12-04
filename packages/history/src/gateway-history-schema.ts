export const ADD_PI_REASON = `ALTER TABLE files ADD COLUMN pi_reason TEXT CHECK (
    pi_reason IS NULL OR pi_reason IN (
      'full-mode', 'agw-oss-finding', 'laya-threshold',
      'first-phase-uncertain', 'pi-not-selected', 'pi-file-cap',
      'pi-disabled', 'file-excluded', 'detector-skip', 'scan-stopped',
      'pi-error', 'invalid-review-set'
    )
  )`;

export const ADD_PI_SELECTION_REASON = `ALTER TABLE files ADD COLUMN pi_selection_reason TEXT CHECK (
    pi_selection_reason IS NULL OR pi_selection_reason IN (
      'full-mode', 'agw-oss-finding', 'laya-threshold',
      'first-phase-uncertain'
    )
  )`;

/** v12 — stored generic gateway findings and Pi selection reasons. */
export const GATEWAY_HISTORY_MIGRATION: readonly string[] = [
  "ALTER TABLE files RENAME COLUMN pi_reason TO previous_pi_reason",
  "ALTER TABLE files RENAME COLUMN pi_selection_reason TO previous_pi_selection_reason",
  ADD_PI_REASON,
  ADD_PI_SELECTION_REASON,
  `UPDATE files SET
    pi_reason = CASE WHEN previous_pi_reason GLOB '*-oss-finding'
      THEN 'agw-oss-finding' ELSE previous_pi_reason END,
    pi_selection_reason = CASE WHEN previous_pi_selection_reason GLOB '*-oss-finding'
      THEN 'agw-oss-finding' ELSE previous_pi_selection_reason END`,
  "ALTER TABLE files DROP COLUMN previous_pi_reason",
  "ALTER TABLE files DROP COLUMN previous_pi_selection_reason",
  `UPDATE findings SET kind = 'agw-entity'
    WHERE kind GLOB '*-entity' AND kind <> 'agw-entity'
    AND EXISTS (SELECT 1 FROM json_each(findings.detector_ids_json)
      WHERE findings.kind = json_each.value || '-entity')`,
];
