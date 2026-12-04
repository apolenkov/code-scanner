import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import {
  HISTORY_SCHEMA_VERSION,
  migrateHistorySchema,
} from "./history-schema.js";

describe("migrateHistorySchema", () => {
  it("keeps old gateway findings and allows current selection reasons", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec(`CREATE TABLE files (
          pi_reason TEXT CHECK (pi_reason IN ('previous-oss-finding', 'full-mode')),
          pi_selection_reason TEXT CHECK (pi_selection_reason IN ('previous-oss-finding', 'full-mode'))
        );
        CREATE TABLE findings (kind TEXT, detector_ids_json TEXT);
        INSERT INTO files VALUES ('previous-oss-finding', 'previous-oss-finding'), ('full-mode', NULL);
        INSERT INTO findings VALUES ('previous-entity', '["previous"]'), ('person-name', '["previous"]');
        PRAGMA user_version = 11;`);
      migrateHistorySchema(db);
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(
        HISTORY_SCHEMA_VERSION,
      );
      expect(
        db
          .prepare(
            "SELECT pi_reason, pi_selection_reason FROM files ORDER BY rowid",
          )
          .all(),
      ).toEqual([
        {
          pi_reason: "agw-oss-finding",
          pi_selection_reason: "agw-oss-finding",
        },
        { pi_reason: "full-mode", pi_selection_reason: null },
      ]);
      expect(
        db
          .prepare("SELECT kind FROM findings ORDER BY rowid")
          .all()
          .map((row) => row.kind),
      ).toEqual(["agw-entity", "person-name"]);
      expect(() =>
        db.exec(
          "INSERT INTO files VALUES ('agw-oss-finding', 'agw-oss-finding')",
        ),
      ).not.toThrow();
    } finally {
      db.close();
    }
  });

  it("rejects a negative PRAGMA user_version instead of slicing migrations", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA user_version = -1");
    try {
      // A negative stamp makes MIGRATIONS.slice(count from the end) apply the
      // wrong migrations; the read must fail loudly instead.
      expect(() => migrateHistorySchema(db)).toThrow(/user_version/);
    } finally {
      db.close();
    }
  });

  it("reports the migration failure when ROLLBACK also fails", () => {
    const db = new DatabaseSync(":memory:");
    // The first migration creates `scans`: a clashing table makes it fail.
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
    try {
      expect(() => migrateHistorySchema(flaky)).toThrow(/scans/);
    } finally {
      db.close();
    }
  });
});
