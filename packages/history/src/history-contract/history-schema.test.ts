import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, onTestFinished } from "vitest";

import { createHistorySchema, HISTORY_SCHEMA_VERSION } from "./history-schema.js";

/** The schema of a new database. Stored databases carry exactly this shape
 * under the same version, so a change here needs a new version and a
 * migration. */
const EXPECTED = {
  files: {
    columns: [
      "scan_id TEXT NOT NULL PK1",
      "path TEXT NOT NULL PK2",
      "sha256 TEXT NOT NULL",
      "verdict TEXT NOT NULL",
      "skip_reason TEXT",
      "streams_json TEXT NOT NULL",
      "error_code TEXT",
      "pi_status TEXT",
      "pi_reason TEXT",
      "pi_selection_reason TEXT",
    ],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: [
      "idx_files_scan_verdict (scan_id, verdict)",
      "sqlite_autoindex_files_1 (scan_id, path) unique",
    ],
    checks: [
      "verdict IN ('flagged', 'clean', 'error', 'skipped')",
      "pi_status IS NULL OR pi_status IN ('checked', 'not-selected', 'error', 'technical-skip')",
      "pi_reason IS NULL OR pi_reason IN ('full-mode', 'agw-oss-finding', 'laya-threshold', 'first-phase-uncertain', 'pi-not-selected', 'pi-file-cap', 'pi-disabled', 'file-excluded', 'detector-skip', 'scan-stopped', 'pi-error', 'invalid-review-set')",
      "pi_selection_reason IS NULL OR pi_selection_reason IN ('full-mode', 'agw-oss-finding', 'laya-threshold', 'first-phase-uncertain')",
    ],
  },
  findings: {
    columns: [
      "scan_id TEXT NOT NULL PK1",
      "finding_id TEXT NOT NULL PK2",
      "kind TEXT NOT NULL",
      "severity TEXT NOT NULL",
      "detector_ids_json TEXT NOT NULL",
      "paths_json TEXT NOT NULL",
      "excerpt_masked TEXT NOT NULL",
      "span_json TEXT",
      "confidence TEXT NOT NULL",
      "detector_version TEXT NOT NULL",
      "group_sha256 TEXT NOT NULL PK3",
      "engines_json TEXT",
      "rule_ids_json TEXT",
      "pi_reviews_json TEXT",
      "stream_key TEXT",
      "superseded INTEGER NOT NULL DEFAULT 0",
    ],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: [
      "idx_findings_scan_group (scan_id, group_sha256)",
      "idx_findings_scan_kind (scan_id, kind)",
      "idx_findings_scan_severity (scan_id, severity)",
      "sqlite_autoindex_findings_1 (scan_id, finding_id, group_sha256) unique",
    ],
    checks: [],
  },
  groups_done: {
    columns: ["scan_id TEXT NOT NULL PK1", "resume_key TEXT NOT NULL PK2", "run_id INTEGER"],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: [
      "idx_groups_done_scan_run (scan_id, run_id)",
      "sqlite_autoindex_groups_done_1 (scan_id, resume_key) unique",
    ],
    checks: [],
  },
  judgments: {
    columns: [
      "scan_id TEXT NOT NULL PK1",
      "finding_id TEXT NOT NULL PK2",
      "input_hash TEXT NOT NULL",
      "judge_fp TEXT NOT NULL",
      "confidence TEXT NOT NULL",
    ],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: ["sqlite_autoindex_judgments_1 (scan_id, finding_id) unique"],
    checks: ["confidence IN ('low', 'medium', 'high')"],
  },
  laya_assessments: {
    columns: [
      "scan_id TEXT NOT NULL PK1",
      "group_sha256 TEXT NOT NULL PK2",
      "paths_json TEXT NOT NULL",
      "assessment_json TEXT NOT NULL",
    ],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: [
      "idx_laya_assessments_scan (scan_id)",
      "sqlite_autoindex_laya_assessments_1 (scan_id, group_sha256) unique",
    ],
    checks: [],
  },
  queued_scans: {
    columns: [
      "sequence INTEGER PK1",
      "ticket_id TEXT NOT NULL",
      "enqueued_at INTEGER NOT NULL",
      "state TEXT NOT NULL",
      "request_json TEXT",
      "scan_id TEXT",
      "error_code TEXT",
    ],
    foreignKeys: [],
    indexes: [
      "sqlite_autoindex_queued_scans_1 (ticket_id) unique",
      "sqlite_autoindex_queued_scans_2 (scan_id) unique",
    ],
    checks: [
      "state IN ('queued','started','cancelled','failed')",
      "error_code IN ('deadline-past','queue-request-invalid','preflight-failed')",
      "(state = 'queued' AND request_json IS NOT NULL) OR (state != 'queued' AND request_json IS NULL)",
    ],
  },
  run_lock: {
    columns: [
      "id INTEGER PK1",
      "owner_token TEXT NOT NULL",
      "pid INTEGER NOT NULL",
      "scan_id TEXT NOT NULL",
      "heartbeat_at INTEGER NOT NULL",
      "stop_requested INTEGER NOT NULL DEFAULT 0",
    ],
    foreignKeys: [],
    indexes: [],
    checks: ["id = 1"],
  },
  scan_manifest: {
    columns: [
      "scan_id TEXT NOT NULL PK1",
      "path TEXT NOT NULL PK2",
      "mode INTEGER NOT NULL",
      "sha256 TEXT",
    ],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: ["sqlite_autoindex_scan_manifest_1 (scan_id, path) unique"],
    checks: ["sha256 IS NULL OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')"],
  },
  scan_runs: {
    columns: [
      "id INTEGER PK1",
      "scan_id TEXT NOT NULL",
      "kind TEXT NOT NULL",
      "detector_id TEXT",
      "detector_fp TEXT",
      "input_fp TEXT",
      "status TEXT NOT NULL",
      "started_at INTEGER NOT NULL",
      "finished_at INTEGER",
      "done_at_start INTEGER NOT NULL DEFAULT 0",
      "done_at_end INTEGER",
      "detail_json TEXT",
    ],
    foreignKeys: ["scan_id -> scans.id"],
    indexes: ["idx_scan_runs_scan (scan_id)"],
    checks: [
      "kind IN ('scan', 'stream')",
      "status IN ('running', 'completed', 'stopped-manual', 'stopped-deadline', 'failed')",
    ],
  },
  scans: {
    columns: [
      "id TEXT PK1",
      "target_dir TEXT NOT NULL",
      "head_sha TEXT",
      "started_at INTEGER NOT NULL",
      "finished_at INTEGER",
      "status TEXT NOT NULL",
      "streams_json TEXT NOT NULL",
      "config_hash TEXT NOT NULL",
      "reveal INTEGER NOT NULL DEFAULT 0",
      "progress_done INTEGER NOT NULL DEFAULT 0",
      "progress_total INTEGER NOT NULL DEFAULT 0",
      "summary_json TEXT",
      "request_json TEXT",
      "manifest_complete INTEGER NOT NULL DEFAULT 0",
      "progress_json TEXT",
      "stream_state_json TEXT",
    ],
    foreignKeys: [],
    indexes: ["sqlite_autoindex_scans_1 (id) unique"],
    checks: [
      "status IN ('running', 'completed', 'stopped-manual', 'stopped-deadline', 'failed')",
      "manifest_complete IN (0, 1)",
    ],
  },
  sqlite_sequence: {
    columns: ["name", "seq"],
    foreignKeys: [],
    indexes: [],
    checks: [],
  },
};

const memoryDb = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  onTestFinished(() => {
    db.close();
  });
  return db;
};

const squash = (sql: string): string =>
  sql.replaceAll(/\s+/g, " ").replaceAll("( ", "(").replaceAll(" )", ")").trim();

const nextDepth = (depth: number, char: string): number => {
  if (char === "(") return depth + 1;
  if (char === ")") return depth - 1;
  return depth;
};

const matchingClose = (tail: string): number => {
  const state = Array.from({ length: tail.length }, (_, index) => tail.charAt(index)).reduce<{
    readonly depth: number;
    readonly end: number;
  }>(
    (acc, char, index) => {
      if (acc.end !== -1 || acc.depth === 0) return acc;
      const depth = nextDepth(acc.depth, char);
      return { depth, end: depth === 0 ? index : -1 };
    },
    { depth: 1, end: -1 },
  );
  return state.end === -1 ? tail.length - 1 : state.end;
};

/** The expression of every CHECK in a CREATE TABLE text. */
const checksOf = (sql: string): readonly string[] =>
  sql
    .split("CHECK (")
    .slice(1)
    .map((tail) => squash(tail.slice(0, matchingClose(tail))));

const describeColumn = (column: Record<string, unknown>): string =>
  [
    String(column.name),
    String(column.type),
    column.notnull === 1 ? "NOT NULL" : "",
    typeof column.dflt_value === "string" ? `DEFAULT ${column.dflt_value}` : "",
    column.pk === 0 ? "" : `PK${String(column.pk)}`,
    column.hidden === 0 ? "" : "HIDDEN",
  ]
    .filter(Boolean)
    .join(" ");

const describeTable = (db: DatabaseSync, name: string, sql: string) => {
  const pragma = (statement: string, argument: string) =>
    db.prepare(`PRAGMA ${statement}("${argument}")`).all();
  return {
    columns: pragma("table_xinfo", name).map(describeColumn),
    foreignKeys: pragma("foreign_key_list", name).map(
      (key) => `${String(key.from)} -> ${String(key.table)}.${String(key.to)}`,
    ),
    indexes: pragma("index_list", name)
      .map((index) => {
        const columns = pragma("index_info", String(index.name))
          .map((column) => String(column.name))
          .join(", ");
        const unique = index.unique === 1 ? " unique" : "";
        return `${String(index.name)} (${columns})${unique}`;
      })
      .toSorted((a, b) => a.localeCompare(b)),
    checks: checksOf(sql),
  };
};

const versionOf = (db: DatabaseSync): unknown =>
  db.prepare("PRAGMA user_version").get()?.user_version;

const expectedShapeTest = (): void => {
  it("builds the expected columns, keys, indexes and CHECKs", () => {
    const db = memoryDb();
    createHistorySchema(db);
    const tables = db
      .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => [String(row.name), describeTable(db, String(row.name), String(row.sql))]);
    expect(Object.fromEntries(tables)).toEqual(EXPECTED);
    expect(versionOf(db)).toBe(HISTORY_SCHEMA_VERSION);
    expect(HISTORY_SCHEMA_VERSION).toBe(12);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE type IN ('view', 'trigger')").get()
        ?.n,
    ).toBe(0);
  });
};

const existingSchemaTest = (): void => {
  it("leaves a schema another process has just created as it is", () => {
    const db = memoryDb();
    createHistorySchema(db);
    db.exec(
      "INSERT INTO run_lock (id, owner_token, pid, scan_id, heartbeat_at) VALUES (1, 'o', 1, 's', 1)",
    );
    createHistorySchema(db);
    expect(db.prepare("SELECT COUNT(*) AS n FROM run_lock").get()?.n).toBe(1);
  });
};

const otherVersionTest = (): void => {
  it("refuses a database stamped with another version", () => {
    const db = memoryDb();
    db.exec("PRAGMA user_version = 13");
    expect(() => {
      createHistorySchema(db);
    }).toThrow("history: schema v13 is unsupported; no changes made");
    expect(db.isTransaction).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema").get()?.n).toBe(0);
  });
};

const rollbackFailureTest = (): void => {
  it("reports the definition failure when ROLLBACK also fails", () => {
    const db = memoryDb();
    // The first definition creates `scans`: a clashing table makes it fail.
    db.exec("CREATE TABLE scans (x)");
    // A second ROLLBACK throws "no transaction is active", as it does after
    // SQLite dropped the transaction on its own.
    const flaky = new Proxy(db, {
      get: (target, property) => {
        if (property === "exec") {
          return (sql: string) => {
            target.exec(sql);
            if (sql === "ROLLBACK") target.exec(sql);
          };
        }
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    expect(() => {
      createHistorySchema(flaky);
    }).toThrow(/scans/);
  });
};

describe("createHistorySchema", () => {
  expectedShapeTest();
  existingSchemaTest();
  otherVersionTest();
  rollbackFailureTest();
});
