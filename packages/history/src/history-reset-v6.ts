/** Exact v6 shape accepted by the authorized default-history reset. */
export const RESETTABLE_HISTORY_SCHEMA_VERSION = 6;

export const V6_TABLE_COLUMNS: Readonly<
  Record<string, readonly (readonly [name: string, type: string])[]>
> = {
  scans: [
    ["id", "TEXT"],
    ["target_dir", "TEXT"],
    ["head_sha", "TEXT"],
    ["started_at", "INTEGER"],
    ["finished_at", "INTEGER"],
    ["status", "TEXT"],
    ["streams_json", "TEXT"],
    ["config_hash", "TEXT"],
    ["reveal", "INTEGER"],
    ["progress_done", "INTEGER"],
    ["progress_total", "INTEGER"],
    ["summary_json", "TEXT"],
    ["request_json", "TEXT"],
    ["manifest_complete", "INTEGER"],
  ],
  files: [
    ["scan_id", "TEXT"],
    ["path", "TEXT"],
    ["sha256", "TEXT"],
    ["verdict", "TEXT"],
    ["skip_reason", "TEXT"],
    ["streams_json", "TEXT"],
    ["error_code", "TEXT"],
  ],
  findings: [
    ["scan_id", "TEXT"],
    ["finding_id", "TEXT"],
    ["kind", "TEXT"],
    ["severity", "TEXT"],
    ["detector_ids_json", "TEXT"],
    ["paths_json", "TEXT"],
    ["excerpt_masked", "TEXT"],
    ["span_json", "TEXT"],
    ["confidence", "TEXT"],
    ["detector_version", "TEXT"],
    ["group_sha256", "TEXT"],
    ["engines_json", "TEXT"],
    ["rule_ids_json", "TEXT"],
  ],
  groups_done: [
    ["scan_id", "TEXT"],
    ["resume_key", "TEXT"],
    ["run_id", "INTEGER"],
  ],
  scan_runs: [
    ["id", "INTEGER"],
    ["scan_id", "TEXT"],
    ["kind", "TEXT"],
    ["detector_id", "TEXT"],
    ["detector_fp", "TEXT"],
    ["input_fp", "TEXT"],
    ["status", "TEXT"],
    ["started_at", "INTEGER"],
    ["finished_at", "INTEGER"],
    ["done_at_start", "INTEGER"],
    ["done_at_end", "INTEGER"],
    ["detail_json", "TEXT"],
  ],
  judgments: [
    ["scan_id", "TEXT"],
    ["finding_id", "TEXT"],
    ["input_hash", "TEXT"],
    ["judge_fp", "TEXT"],
    ["confidence", "TEXT"],
  ],
  run_lock: [
    ["id", "INTEGER"],
    ["owner_token", "TEXT"],
    ["pid", "INTEGER"],
    ["scan_id", "TEXT"],
    ["heartbeat_at", "INTEGER"],
    ["stop_requested", "INTEGER"],
  ],
  scan_manifest: [
    ["scan_id", "TEXT"],
    ["path", "TEXT"],
    ["mode", "INTEGER"],
    ["sha256", "TEXT"],
  ],
};

export const V6_INDEXES = [
  "idx_files_scan_verdict",
  "idx_findings_scan_group",
  "idx_findings_scan_kind",
  "idx_findings_scan_severity",
  "idx_groups_done_scan_run",
  "idx_scan_runs_scan",
] as const;

export const V6_RESET_TABLES = [
  "run_lock",
  "judgments",
  "scan_manifest",
  "groups_done",
  "scan_runs",
  "findings",
  "files",
  "scans",
] as const;
