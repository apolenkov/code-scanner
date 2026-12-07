import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ home: "" }));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => state.home,
}));

const { defaultHistoryPath, openHistory } = await import("./open-history.js");

const dirs: string[] = [];

const freshHome = (): string => {
  state.home = mkdtempSync(join(tmpdir(), "code-scanner-open-version-"));
  dirs.push(state.home);
  return state.home;
};

/** A database with one table and one row, stamped with `version`. */
const seed = (dbPath: string, version: number): void => {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE scans (id TEXT PRIMARY KEY)");
    db.exec("INSERT INTO scans VALUES ('kept')");
    db.exec(`PRAGMA user_version = ${version}`);
  } finally {
    db.close();
  }
};

const modeOf = (path: string): number => statSync(path).mode & 0o777;

const snapshotOf = (dbPath: string) => ({
  bytes: readFileSync(dbPath),
  fileMode: modeOf(dbPath),
  directoryMode: modeOf(dirname(dbPath)),
});

const inspect = (dbPath: string) => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return {
      version: db.prepare("PRAGMA user_version").get()?.user_version,
      objects: db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all()
        .map((row) => row.name),
    };
  } finally {
    db.close();
  }
};

const expectRefusal = (dbPath: string, message: string): void => {
  const before = snapshotOf(dbPath);
  let opened: ReturnType<typeof openHistory> | undefined;
  try {
    expect(() => {
      opened = openHistory(dbPath);
    }).toThrow(new Error(message));
  } finally {
    opened?.close();
  }
  expect(snapshotOf(dbPath)).toEqual(before);
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const UNSUPPORTED_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13];

describe("openHistory with another schema version", () => {
  it.each(UNSUPPORTED_VERSIONS)(
    "refuses v%d at the default path without touching bytes or permissions",
    (version) => {
      freshHome();
      const dbPath = defaultHistoryPath();
      seed(dbPath, version);
      for (const [directoryMode, fileMode] of [
        [0o700, 0o600],
        [0o755, 0o644],
      ] as const) {
        chmodSync(dirname(dbPath), directoryMode);
        chmodSync(dbPath, fileMode);
        expectRefusal(
          dbPath,
          `history: schema v${version} is unsupported; no changes made`,
        );
      }
      expect(inspect(dbPath)).toEqual({ version, objects: ["scans"] });
    },
  );

  it.each(UNSUPPORTED_VERSIONS)(
    "refuses v%d at another path without touching bytes or permissions",
    (version) => {
      const dbPath = join(freshHome(), "elsewhere", "history.db");
      seed(dbPath, version);
      chmodSync(dbPath, 0o644);
      expectRefusal(
        dbPath,
        `history: schema v${version} is unsupported; no changes made`,
      );
    },
  );

  it("refuses a non-empty database without a version stamp", () => {
    freshHome();
    const dbPath = defaultHistoryPath();
    seed(dbPath, 0);
    chmodSync(dbPath, 0o644);
    expectRefusal(
      dbPath,
      "history: unversioned database is not empty; no changes made",
    );
  });
});

describe("openHistory creating a new database", () => {
  it("creates v12 directly, private to the owner", () => {
    freshHome();
    const dbPath = defaultHistoryPath();
    openHistory(dbPath).close();
    expect(inspect(dbPath).version).toBe(12);
    expect(modeOf(dirname(dbPath))).toBe(0o700);
    expect(modeOf(dbPath)).toBe(0o600);
  });

  it("leaves no table and no stamp when a definition fails, then recovers", () => {
    freshHome();
    const dbPath = defaultHistoryPath();
    const exec = Reflect.get(DatabaseSync.prototype, "exec");
    const executed: string[] = [];
    vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
      this: DatabaseSync,
      sql: string,
    ) {
      if (sql.startsWith("CREATE TABLE scan_runs")) {
        throw new Error("injected definition failure");
      }
      executed.push(sql);
      exec.call(this, sql);
    });
    expect(() => openHistory(dbPath)).toThrow("injected definition failure");
    vi.restoreAllMocks();

    // The failure struck midway: earlier definitions had already run.
    expect(executed.some((sql) => sql.startsWith("CREATE TABLE scans"))).toBe(
      true,
    );
    expect(inspect(dbPath)).toEqual({ version: 0, objects: [] });
    openHistory(dbPath).close();
    expect(inspect(dbPath).version).toBe(12);
  });
});
