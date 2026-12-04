import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ home: "", failMigration: false }));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => state.home,
}));
vi.mock("./history-schema.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./history-schema.js")>();
  return {
    ...actual,
    migrateHistorySchema: (db: DatabaseSync, target?: number) => {
      if (state.failMigration && target === undefined) {
        throw new Error("injected v11 creation failure");
      }
      actual.migrateHistorySchema(db, target);
    },
  };
});

const { openHistory } = await import("./open-history.js");
const { migrateHistorySchema } = await import("./history-schema.js");

const dirs: string[] = [];

const createDefaultV6 = (): string => {
  state.home = mkdtempSync(join(tmpdir(), "code-scanner-open-reset-"));
  dirs.push(state.home);
  const dir = join(state.home, ".code-scanner");
  mkdirSync(dir, { mode: 0o700 });
  const dbPath = join(dir, "history.db");
  const db = new DatabaseSync(dbPath);
  migrateHistorySchema(db, 6);
  db.exec(
    `INSERT INTO scans (id, target_dir, started_at, status, streams_json,
       config_hash, reveal, progress_done, progress_total)
     VALUES ('v6-scan', '/x', 1, 'completed', '[]', 'h', 0, 0, 0)`,
  );
  db.close();
  chmodSync(dbPath, 0o600);
  return dbPath;
};

afterEach(() => {
  state.failMigration = false;
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const versionAndScans = (dbPath: string) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return {
      version: db.prepare("PRAGMA user_version").get(),
      scans: db.prepare("SELECT id FROM scans").all(),
    };
  } finally {
    db.close();
  }
};

describe("openHistory v6 reset atomicity", () => {
  it("rolls the v6 reset back when v11 creation fails", () => {
    const dbPath = createDefaultV6();
    state.failMigration = true;
    expect(() => openHistory(dbPath)).toThrow(/injected v11 creation failure/);
    expect(versionAndScans(dbPath)).toEqual({
      version: { user_version: 6 },
      scans: [{ id: "v6-scan" }],
    });
    expect(statSync(dbPath).mode & 0o777).toBe(0o600);
  });

  it.each([
    { directoryMode: 0o755, fileMode: 0o600 },
    { directoryMode: 0o700, fileMode: 0o644 },
  ])(
    "refuses v6 reset with original directory=$directoryMode file=$fileMode permissions",
    ({ directoryMode, fileMode }) => {
      const dbPath = createDefaultV6();
      chmodSync(dirname(dbPath), directoryMode);
      chmodSync(dbPath, fileMode);
      const before = versionAndScans(dbPath);
      let opened: ReturnType<typeof openHistory> | undefined;
      try {
        expect(() => {
          opened = openHistory(dbPath);
        }).toThrow(/unsupported; no changes made/);
      } finally {
        opened?.close();
      }
      expect(versionAndScans(dbPath)).toEqual(before);
      expect(statSync(dirname(dbPath)).mode & 0o777).toBe(directoryMode);
      expect(statSync(dbPath).mode & 0o777).toBe(fileMode);
    },
  );

  it("resets v6 and creates v12 in one transaction on success", () => {
    const dbPath = createDefaultV6();
    openHistory(dbPath).close();
    expect(versionAndScans(dbPath)).toEqual({
      version: { user_version: 12 },
      scans: [],
    });
  });
});
