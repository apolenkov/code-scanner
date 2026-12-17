import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

const home = vi.hoisted(() => ({ current: vi.fn<() => string>() }));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof nodeOs>()),
  homedir: () => home.current(),
}));

const { defaultHistoryPath, openHistory } = await import("./open-history.js");

const freshHome = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-open-version-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  home.current.mockReturnValue(dir);
  return dir;
};

/** A database with one table and one row, stamped with `version`. */
const seed = (dbPath: string, version: number): void => {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE scans (id TEXT PRIMARY KEY)");
    db.exec("INSERT INTO scans VALUES ('kept')");
    db.exec(`PRAGMA user_version = ${String(version)}`);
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
        .prepare("SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
        .all()
        .map((row) => row.name),
    };
  } finally {
    db.close();
  }
};

const expectRefusal = (dbPath: string, message: string): void => {
  const before = snapshotOf(dbPath);
  expect(() => {
    const opened = openHistory(dbPath);
    opened.close();
  }).toThrow(new Error(message));
  expect(snapshotOf(dbPath)).toEqual(before);
};

afterEach(() => {
  vi.restoreAllMocks();
});

const UNSUPPORTED_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13];

const runRefusalAtDefaultPath = (version: number): void => {
  freshHome();
  const dbPath = defaultHistoryPath();
  seed(dbPath, version);
  (
    [
      [0o700, 0o600],
      [0o755, 0o644],
    ] as const
  ).forEach(([directoryMode, fileMode]) => {
    chmodSync(dirname(dbPath), directoryMode);
    chmodSync(dbPath, fileMode);
    expectRefusal(dbPath, `history: schema v${String(version)} is unsupported; no changes made`);
  });
  expect(inspect(dbPath)).toEqual({ version, objects: ["scans"] });
};

const refusalAtDefaultPathTest = (): void => {
  it.each(UNSUPPORTED_VERSIONS)(
    "refuses v%d at the default path without touching bytes or permissions",
    runRefusalAtDefaultPath,
  );
};

const runRefusalAtAnotherPath = (version: number): void => {
  const dbPath = join(freshHome(), "elsewhere", "history.db");
  seed(dbPath, version);
  chmodSync(dbPath, 0o644);
  expectRefusal(dbPath, `history: schema v${String(version)} is unsupported; no changes made`);
};

const refusalAtAnotherPathTest = (): void => {
  it.each(UNSUPPORTED_VERSIONS)(
    "refuses v%d at another path without touching bytes or permissions",
    runRefusalAtAnotherPath,
  );
};

const runUnversioned = (): void => {
  freshHome();
  const dbPath = defaultHistoryPath();
  seed(dbPath, 0);
  chmodSync(dbPath, 0o644);
  expectRefusal(dbPath, "history: unversioned database is not empty; no changes made");
};

const unversionedTest = (): void => {
  it("refuses a non-empty database without a version stamp", runUnversioned);
};

const runCreatesPrivate = (): void => {
  freshHome();
  const dbPath = defaultHistoryPath();
  openHistory(dbPath).close();
  expect(inspect(dbPath).version).toBe(12);
  expect(modeOf(dirname(dbPath))).toBe(0o700);
  expect(modeOf(dbPath)).toBe(0o600);
};

const createsPrivateTest = (): void => {
  it("creates v12 directly, private to the owner", runCreatesPrivate);
};

const runRecoversAfterFailure = (): void => {
  freshHome();
  const dbPath = defaultHistoryPath();
  const executed = vi.fn<(sql: string) => void>();
  const originalExec = Reflect.get(DatabaseSync.prototype, "exec");
  const wrappedExec = new Proxy(originalExec, {
    apply: (target, thisArg, args: [sql: string]): void => {
      const sql = args[0];
      if (sql.startsWith("CREATE TABLE scan_runs")) {
        throw new Error("injected definition failure");
      }
      executed(sql);
      Reflect.apply(target, thisArg, args);
    },
  });
  vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(wrappedExec);
  expect(() => openHistory(dbPath)).toThrow("injected definition failure");
  vi.restoreAllMocks();

  // The failure struck midway: earlier definitions had already run.
  expect(executed.mock.calls.some(([sql]) => sql.startsWith("CREATE TABLE scans"))).toBe(true);
  expect(inspect(dbPath)).toEqual({ version: 0, objects: [] });
  openHistory(dbPath).close();
  expect(inspect(dbPath).version).toBe(12);
};

const recoversAfterFailureTest = (): void => {
  it(
    "leaves no table and no stamp when a definition fails, then recovers",
    runRecoversAfterFailure,
  );
};

describe("openHistory with another schema version", () => {
  refusalAtDefaultPathTest();
  refusalAtAnotherPathTest();
  unversionedTest();
});

describe("openHistory creating a new database", () => {
  createsPrivateTest();
  recoversAfterFailureTest();
});
