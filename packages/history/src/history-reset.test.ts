import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getuid } from "node:process";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  preflightHistoryDatabase,
  resetValidatedDefaultV6,
} from "./history-reset.js";
import { migrateHistorySchema } from "./history-schema.js";

const dirs: string[] = [];

const tempDir = (): string => {
  const path = mkdtempSync(join(tmpdir(), "code-scanner-history-reset-"));
  dirs.push(path);
  return path;
};

const createV6Database = (dbPath: string): void => {
  const db = new DatabaseSync(dbPath);
  migrateHistorySchema(db, 6);
  db.close();
  chmodSync(dbPath, 0o600);
};

const bytes = (path: string): Buffer => readFileSync(path);

const createAlteredV6Database = (
  dbPath: string,
  objectName: string,
  mutate: (sql: string) => string,
): void => {
  const reference = new DatabaseSync(":memory:");
  const db = new DatabaseSync(dbPath);
  try {
    migrateHistorySchema(reference, 6);
    const definitions = reference
      .prepare(
        `SELECT type, name, sql FROM sqlite_schema
         WHERE name NOT LIKE 'sqlite_%'
         ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`,
      )
      .all();
    if (!definitions.some((definition) => definition.name === objectName)) {
      throw new Error(`missing sqlite schema SQL for ${objectName}`);
    }
    for (const definition of definitions) {
      if (typeof definition.sql !== "string") {
        throw new TypeError(
          `invalid sqlite schema SQL for ${String(definition.name)}`,
        );
      }
      const sql =
        definition.name === objectName
          ? mutate(definition.sql)
          : definition.sql;
      db.exec(sql);
    }
    db.exec("PRAGMA user_version = 6");
  } finally {
    db.close();
    reference.close();
  }
  chmodSync(dbPath, 0o600);
};

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("C8 history reset preflight", () => {
  it("upgrades an existing v7 database to v12 in place, keeping its rows", () => {
    const dir = tempDir();
    chmodSync(dir, 0o700);
    const dbPath = join(dir, "history.db");
    const seed = new DatabaseSync(dbPath);
    migrateHistorySchema(seed, 7);
    seed.exec(
      `INSERT INTO scans (id, target_dir, started_at, status, streams_json,
         config_hash, reveal, progress_done, progress_total)
       VALUES ('s1', '/r', 1, 'completed', '[]', 'h', 0, 0, 0)`,
    );
    seed.close();
    chmodSync(dbPath, 0o600);

    expect(preflightHistoryDatabase(dbPath, dbPath, getuid?.())).toBe(
      "current",
    );
    const db = new DatabaseSync(dbPath);
    migrateHistorySchema(db);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({
      user_version: 12,
    });
    expect(db.prepare("SELECT id FROM scans").all()).toEqual([{ id: "s1" }]);
    db.close();
  });

  it("upgrades an existing v8 database to v12 in place, keeping its rows", () => {
    const dir = tempDir();
    chmodSync(dir, 0o700);
    const dbPath = join(dir, "history.db");
    const seed = new DatabaseSync(dbPath);
    migrateHistorySchema(seed, 8);
    seed.exec(
      `INSERT INTO scans (id, target_dir, started_at, status, streams_json,
         config_hash, reveal, progress_done, progress_total)
       VALUES ('s1', '/r', 1, 'completed', '[]', 'h', 0, 0, 0)`,
    );
    seed.close();
    chmodSync(dbPath, 0o600);

    expect(preflightHistoryDatabase(dbPath, dbPath, getuid?.())).toBe(
      "current",
    );
    const db = new DatabaseSync(dbPath);
    migrateHistorySchema(db);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({
      user_version: 12,
    });
    expect(db.prepare("SELECT id FROM scans").all()).toEqual([{ id: "s1" }]);
    expect(
      db.prepare("SELECT progress_json FROM scans WHERE id = 's1'").get(),
    ).toEqual({ progress_json: null });
    db.close();
  });

  it("resets only the exact, owned default v6 database before creating v12", () => {
    const dir = tempDir();
    chmodSync(dir, 0o700);
    const dbPath = join(dir, "history.db");
    createV6Database(dbPath);

    expect(preflightHistoryDatabase(dbPath, dbPath, getuid?.())).toBe(
      "reset-v6",
    );

    const db = new DatabaseSync(dbPath);
    resetValidatedDefaultV6(db, dbPath, dbPath);
    migrateHistorySchema(db);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({
      user_version: 12,
    });
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'laya_assessments'",
        )
        .get(),
    ).toEqual({ name: "laya_assessments" });
    db.close();
    expect(lstatSync(dbPath).mode & 0o777).toBe(0o600);
  });

  it("refuses a v6 database outside the exact default path without changing it", () => {
    const dir = tempDir();
    const dbPath = join(dir, "history.db");
    createV6Database(dbPath);
    const before = bytes(dbPath);

    expect(() =>
      preflightHistoryDatabase(dbPath, join(dir, "other.db")),
    ).toThrow(/unsupported.*no changes made/);
    expect(bytes(dbPath)).toEqual(before);
  });

  it("refuses a database not owned by the current user without changing it", () => {
    const dir = tempDir();
    chmodSync(dir, 0o700);
    const dbPath = join(dir, "history.db");
    createV6Database(dbPath);
    const before = bytes(dbPath);

    expect(() =>
      preflightHistoryDatabase(dbPath, dbPath, (getuid?.() ?? 0) + 1),
    ).toThrow(/unsupported.*no changes made/);
    expect(bytes(dbPath)).toEqual(before);
  });

  it("refuses a symlink at the default db path without touching its target", () => {
    const dir = tempDir();
    const target = join(dir, "target.db");
    createV6Database(target);
    const link = join(dir, "history.db");
    symlinkSync(target, link);
    const before = bytes(target);

    expect(() => preflightHistoryDatabase(link, link)).toThrow(
      /unsupported database object.*no changes made/,
    );
    expect(bytes(target)).toEqual(before);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it("refuses a v6-shaped database with an unexpected column type", () => {
    const dir = tempDir();
    chmodSync(dir, 0o700);
    const dbPath = join(dir, "history.db");
    createV6Database(dbPath);
    const db = new DatabaseSync(dbPath);
    db.exec("ALTER TABLE findings RENAME TO findings_v6");
    db.exec(`CREATE TABLE findings (
      scan_id TEXT NOT NULL REFERENCES scans(id),
      finding_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      severity BLOB NOT NULL,
      detector_ids_json TEXT NOT NULL,
      paths_json TEXT NOT NULL,
      excerpt_masked TEXT NOT NULL,
      span_json TEXT,
      confidence TEXT NOT NULL,
      detector_version TEXT NOT NULL,
      group_sha256 TEXT NOT NULL,
      engines_json TEXT,
      rule_ids_json TEXT,
      PRIMARY KEY (scan_id, finding_id, group_sha256)
    )`);
    db.exec("DROP TABLE findings_v6");
    db.exec("CREATE INDEX idx_findings_scan_kind ON findings (scan_id, kind)");
    db.exec(
      "CREATE INDEX idx_findings_scan_severity ON findings (scan_id, severity)",
    );
    db.exec(
      "CREATE INDEX idx_findings_scan_group ON findings (scan_id, group_sha256)",
    );
    db.close();
    const before = bytes(dbPath);

    expect(() => preflightHistoryDatabase(dbPath, dbPath, getuid?.())).toThrow(
      /unsupported.*no changes made/,
    );
    expect(bytes(dbPath)).toEqual(before);
  });

  it.each([
    [
      "primary key order",
      "findings",
      (sql: string) =>
        sql.replace(
          "PRIMARY KEY (scan_id, finding_id, group_sha256)",
          "PRIMARY KEY (scan_id, group_sha256, finding_id)",
        ),
    ],
    [
      "foreign key target",
      "findings",
      (sql: string) =>
        sql.replace("REFERENCES scans(id)", "REFERENCES scans(target_dir)"),
    ],
    [
      "check constraint",
      "scans",
      (sql: string) => sql.replace("'failed'", "'unknown'"),
    ],
    [
      "index columns",
      "idx_findings_scan_group",
      (sql: string) =>
        sql.replace("(scan_id, group_sha256)", "(scan_id, finding_id)"),
    ],
  ])(
    "refuses changed v6 %s SQL without changing the database",
    (_label, objectName, mutate) => {
      const dir = tempDir();
      chmodSync(dir, 0o700);
      const dbPath = join(dir, "history.db");
      createAlteredV6Database(dbPath, objectName, mutate);
      const before = bytes(dbPath);

      expect(() =>
        preflightHistoryDatabase(dbPath, dbPath, getuid?.()),
      ).toThrow(/unsupported.*no changes made/);
      expect(bytes(dbPath)).toEqual(before);
    },
    15_000,
  );

  it("rejects legacy schemas without migrating or rewriting their bytes", () => {
    const dir = tempDir();
    const dbPath = join(dir, "history.db");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE legacy (id TEXT PRIMARY KEY)");
    db.exec("PRAGMA user_version = 5");
    db.close();
    const before = bytes(dbPath);

    expect(() =>
      preflightHistoryDatabase(dbPath, join(dir, "default.db")),
    ).toThrow(/unsupported.*no changes made/);
    expect(bytes(dbPath)).toEqual(before);
  });
});
