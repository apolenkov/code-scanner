import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { preflightHistoryDatabase } from "./history-preflight.js";

const dirs: string[] = [];

const tempDbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-preflight-"));
  dirs.push(dir);
  return join(dir, "history.db");
};

const databaseWith = (sql: string): string => {
  const dbPath = tempDbPath();
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
  return dbPath;
};

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("history preflight", () => {
  it("plans a missing or an empty unstamped database as fresh", () => {
    expect(preflightHistoryDatabase(tempDbPath())).toBe("fresh");
    expect(
      preflightHistoryDatabase(databaseWith("PRAGMA user_version = 0")),
    ).toBe("fresh");
  });

  it("plans the current version as current", () => {
    const dbPath = databaseWith("PRAGMA user_version = 12");
    expect(preflightHistoryDatabase(dbPath)).toBe("current");
  });

  it.each([-1, 6, 11, 13, 99])(
    "refuses version %d without rewriting the file",
    (version) => {
      const dbPath = databaseWith(`PRAGMA user_version = ${version}`);
      const before = readFileSync(dbPath);
      expect(() => preflightHistoryDatabase(dbPath)).toThrow(
        `history: schema v${version} is unsupported; no changes made`,
      );
      expect(readFileSync(dbPath)).toEqual(before);
    },
  );

  it("refuses a symlink at the db path without touching its target", () => {
    const target = databaseWith("PRAGMA user_version = 12");
    const link = tempDbPath();
    symlinkSync(target, link);
    const before = readFileSync(target);

    expect(() => preflightHistoryDatabase(link)).toThrow(
      /unsupported database object.*no changes made/,
    );
    expect(readFileSync(target)).toEqual(before);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it("refuses a directory at the db path", () => {
    const dbPath = tempDbPath();
    mkdirSync(dbPath);
    expect(() => preflightHistoryDatabase(dbPath)).toThrow(
      /unsupported database object.*no changes made/,
    );
  });
});
