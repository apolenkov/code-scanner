import { lstatSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { getuid } from "node:process";
import { DatabaseSync } from "node:sqlite";

import {
  RESETTABLE_HISTORY_SCHEMA_VERSION,
  V6_INDEXES,
  V6_RESET_TABLES,
  V6_TABLE_COLUMNS,
} from "./history-reset-v6.js";
import {
  HISTORY_SCHEMA_VERSION,
  migrateHistorySchema,
} from "./history-schema.js";

const RESTRICTIVE_PERMISSION_MASK = 0o077;

const openReadOnlyHistory = (dbPath: string): DatabaseSync => {
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    throw new Error("history: cannot inspect database; no changes made");
  }
};

const schemaSql = (db: DatabaseSync): string =>
  JSON.stringify(
    db
      .prepare(
        `SELECT type, name, tbl_name, sql FROM sqlite_schema
         WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name`,
      )
      .all()
      .map((row) => [row.type, row.name, row.tbl_name, row.sql]),
  );

/** Compare the full declared schema, including PK order, FK targets, CHECKs
 * and index definitions. Names and column affinities alone are not enough to
 * prove that deleting a database is authorized. The in-memory reference is
 * made by the same frozen v6 DDL used for preflight fixtures. */
const hasExactV6Sql = (db: DatabaseSync): boolean => {
  const expected = new DatabaseSync(":memory:");
  try {
    migrateHistorySchema(expected, RESETTABLE_HISTORY_SCHEMA_VERSION);
    return schemaSql(db) === schemaSql(expected);
  } finally {
    expected.close();
  }
};

export type HistoryOpenPlan = "fresh" | "current" | "reset-v6";

const versionOf = (db: DatabaseSync): number => {
  const value = db.prepare("PRAGMA user_version").get()?.user_version;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new TypeError("history: cannot inspect schema version");
  }
  return value;
};

const sqliteNames = (db: DatabaseSync, type: "table" | "index"): string[] =>
  db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all(type)
    .map((row) => String(row.name));

const namesMatch = (
  actual: readonly string[],
  expected: readonly string[],
): boolean =>
  actual.length === expected.length &&
  actual.every((name, index) => name === expected[index]);

const v6ColumnsMatch = (
  db: DatabaseSync,
  expectedTables: readonly string[],
): boolean =>
  expectedTables.every((table) => {
    const columns = db.prepare(`PRAGMA table_info("${table}")`).all();
    const expected = [...(V6_TABLE_COLUMNS[table] ?? [])].sort(([a], [b]) =>
      a.localeCompare(b),
    );
    const actual = columns
      .map((row) => [String(row.name), String(row.type).toUpperCase()] as const)
      .sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify(actual) === JSON.stringify(expected);
  });

const hasNoViewsOrTriggers = (db: DatabaseSync): boolean => {
  const count = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE type IN ('view', 'trigger') AND name NOT LIKE 'sqlite_%'`,
    )
    .get();
  return count?.n === 0;
};

const hasExpectedV6Tables = (db: DatabaseSync): boolean => {
  const tables = Object.keys(V6_TABLE_COLUMNS).sort((a, b) =>
    a.localeCompare(b),
  );
  return (
    namesMatch(sqliteNames(db, "table"), tables) &&
    v6ColumnsMatch(db, tables) &&
    namesMatch(sqliteNames(db, "index"), V6_INDEXES) &&
    hasExactV6Sql(db) &&
    hasNoViewsOrTriggers(db)
  );
};

const safeOwnedDefaultFile = (
  dbPath: string,
  defaultPath: string,
  uid: number | undefined,
): boolean => {
  if (uid === undefined || resolve(dbPath) !== resolve(defaultPath)) {
    return false;
  }
  const dir = lstatSync(dirname(dbPath), { throwIfNoEntry: false });
  const file = lstatSync(dbPath, { throwIfNoEntry: false });
  return (
    dir !== undefined &&
    dir.isDirectory() &&
    !dir.isSymbolicLink() &&
    dir.uid === uid &&
    (dir.mode & RESTRICTIVE_PERMISSION_MASK) === 0 &&
    file !== undefined &&
    file.isFile() &&
    !file.isSymbolicLink() &&
    file.uid === uid &&
    file.nlink === 1 &&
    (file.mode & RESTRICTIVE_PERMISSION_MASK) === 0
  );
};

const isEmptyUnversionedDatabase = (db: DatabaseSync): boolean => {
  const tableCount = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
    )
    .get();
  return tableCount?.n === 0;
};

const planForVersion = (
  db: DatabaseSync,
  dbPath: string,
  defaultPath: string,
  uid: number | undefined,
  version: number,
): HistoryOpenPlan => {
  if (version === 0) {
    if (!isEmptyUnversionedDatabase(db)) {
      throw new Error(
        "history: unversioned database is not empty; no changes made",
      );
    }
    return "fresh";
  }
  // v7 (the unreleased triage schema) upgrades in place to the current
  // schema through the migrations after it without losing rows (ADR 0015).
  // Any schema newer than the v6 reset stays in the upgrade window.
  if (
    version > RESETTABLE_HISTORY_SCHEMA_VERSION &&
    version <= HISTORY_SCHEMA_VERSION
  ) {
    return "current";
  }
  if (
    version === RESETTABLE_HISTORY_SCHEMA_VERSION &&
    safeOwnedDefaultFile(dbPath, defaultPath, uid) &&
    hasExpectedV6Tables(db)
  ) {
    return "reset-v6";
  }
  throw new Error(
    `history: schema v${version} is unsupported; no changes made`,
  );
};

/** Read-only preflight before pinning/chmod or opening a writable handle.
 * Only the exact owner-verified default v6 database is eligible for the
 * authorized reset; every other old or unknown schema is left untouched. */
export const preflightHistoryDatabase = (
  dbPath: string,
  defaultPath: string,
  uid: number | undefined = getuid?.(),
): HistoryOpenPlan => {
  const file = lstatSync(dbPath, { throwIfNoEntry: false });
  if (file === undefined) return "fresh";
  if (file.isSymbolicLink() || !file.isFile()) {
    throw new Error("history: unsupported database object; no changes made");
  }
  const db = openReadOnlyHistory(dbPath);
  try {
    return planForVersion(db, dbPath, defaultPath, uid, versionOf(db));
  } finally {
    db.close();
  }
};

/** Rechecks the validated object and removes only its CodeScanner v6
 * tables and resets user_version. Runs inside the caller's transaction
 * (see openHistory) so the reset and the v11 creation commit atomically. */
export const resetValidatedDefaultV6 = (
  db: DatabaseSync,
  dbPath: string,
  defaultPath: string,
): void => {
  if (
    versionOf(db) !== RESETTABLE_HISTORY_SCHEMA_VERSION ||
    !safeOwnedDefaultFile(dbPath, defaultPath, getuid?.()) ||
    !hasExpectedV6Tables(db)
  ) {
    throw new Error("history: v6 reset precondition changed; no changes made");
  }
  for (const table of V6_RESET_TABLES) {
    db.exec(`DROP TABLE "${table}"`);
  }
  db.exec("PRAGMA user_version = 0");
};
