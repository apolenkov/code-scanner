// Read-only look at a history file before anything is allowed to change it.

import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { HISTORY_SCHEMA_VERSION, readSchemaVersion, unsupportedSchema } from "./history-schema.js";

export type HistoryOpenPlan = "fresh" | "current";

/** How long a history handle waits for another process to release the database. */
export const BUSY_TIMEOUT_MS = 5000;

const openReadOnlyHistory = (dbPath: string): DatabaseSync => {
  try {
    return new DatabaseSync(dbPath, { readOnly: true, timeout: BUSY_TIMEOUT_MS });
  } catch {
    throw new Error("history: cannot inspect database; no changes made");
  }
};

const hasNoTables = (db: DatabaseSync): boolean => {
  const tableCount = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .get();
  return tableCount?.n === 0;
};

const planFor = (db: DatabaseSync): HistoryOpenPlan => {
  const version = readSchemaVersion(db);
  if (version === HISTORY_SCHEMA_VERSION) return "current";
  if (version !== 0) throw unsupportedSchema(version);
  if (!hasNoTables(db)) {
    throw new Error("history: unversioned database is not empty; no changes made");
  }
  return "fresh";
};

/** Runs before pinning/chmod and before a writable handle: only a missing or
 * empty database and the current schema pass, everything else is left
 * untouched. */
export const preflightHistoryDatabase = (dbPath: string): HistoryOpenPlan => {
  const file = lstatSync(dbPath, { throwIfNoEntry: false });
  if (file === undefined) return "fresh";
  if (file.isSymbolicLink() || !file.isFile()) {
    throw new Error("history: unsupported database object; no changes made");
  }
  const db = openReadOnlyHistory(dbPath);
  try {
    // Keep version and table checks on the same read-only snapshot.
    db.exec("BEGIN");
    const plan = planFor(db);
    db.exec("COMMIT");
    return plan;
  } finally {
    db.close();
  }
};
