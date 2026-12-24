import { spawn } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, onTestFinished } from "vitest";

import { preflightHistoryDatabase } from "./history-preflight.js";

const tempDbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-preflight-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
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

const missingOrEmptyTest = (): void => {
  it("plans a missing or an empty unstamped database as fresh", () => {
    expect(preflightHistoryDatabase(tempDbPath())).toBe("fresh");
    expect(preflightHistoryDatabase(databaseWith("PRAGMA user_version = 0"))).toBe("fresh");
  });
};

const currentVersionTest = (): void => {
  it("plans the current version as current", () => {
    const dbPath = databaseWith("PRAGMA user_version = 12");
    expect(preflightHistoryDatabase(dbPath)).toBe("current");
  });
};

const unsupportedVersionTest = (): void => {
  it.each([-1, 6, 11, 13, 99])("refuses version %d without rewriting the file", (version) => {
    const dbPath = databaseWith(`PRAGMA user_version = ${String(version)}`);
    const before = readFileSync(dbPath);
    expect(() => preflightHistoryDatabase(dbPath)).toThrow(
      `history: schema v${String(version)} is unsupported; no changes made`,
    );
    expect(readFileSync(dbPath)).toEqual(before);
  });
};

const symlinkTest = (): void => {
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
};

const directoryTest = (): void => {
  it("refuses a directory at the db path", () => {
    const dbPath = tempDbPath();
    mkdirSync(dbPath);
    expect(() => preflightHistoryDatabase(dbPath)).toThrow(
      /unsupported database object.*no changes made/,
    );
  });
};

// Holds an exclusive lock from another process, because the preflight blocks this one.
const HOLD_LOCK_MS = 400;
const lockHolderSource = (dbPath: string): string => `
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(${JSON.stringify(dbPath)});
db.exec("BEGIN EXCLUSIVE");
process.stdout.write("LOCKED");
setTimeout(() => { db.exec("COMMIT"); db.close(); }, ${String(HOLD_LOCK_MS)});
`;

const busyWriterTest = (): void => {
  it("waits for another process to release the database instead of failing", async () => {
    const dbPath = databaseWith("PRAGMA user_version = 12");
    const holder = spawn(process.execPath, ["--input-type=module", "-e", lockHolderSource(dbPath)]);
    onTestFinished(() => {
      holder.kill();
    });
    const exited = once(holder, "exit");
    await once(holder.stdout, "data");
    expect(preflightHistoryDatabase(dbPath)).toBe("current");
    await exited;
  });
};

describe("history preflight", () => {
  busyWriterTest();
  missingOrEmptyTest();
  currentVersionTest();
  unsupportedVersionTest();
  symlinkTest();
  directoryTest();
});
