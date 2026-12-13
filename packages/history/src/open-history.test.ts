import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  defaultHistoryPath,
  HISTORY_SCHEMA_VERSION,
  openHistory,
} from "./index.js";
import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  registerCleanup,
  scanInput,
  stores,
  tempDir,
} from "./open-history.fixture.js";

registerCleanup();

describe("defaultHistoryPath", () => {
  it("points at ~/.code-scanner/history.db", () => {
    expect(defaultHistoryPath()).toBe(
      join(homedir(), ".code-scanner", "history.db"),
    );
  });
});

describe("openHistory", () => {
  it("creates the db dir 0700 and the db file 0600", () => {
    const dir = join(tempDir(), "nested", "db");
    const dbPath = dbPathIn(dir);
    const store = openStore(dbPath);
    expect("recordJudgments" in store).toBe(false);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(dbPath).mode & 0o777).toBe(0o600);
  });
});

describe("report-dir permissions (SECURITY.md: findings.db is sensitive)", () => {
  it("pins a pre-existing 0755 report dir to 0700", () => {
    const dir = join(tempDir(), "report");
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    openStore(dbPathIn(dir));
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });

  it("holds db + wal/shm at 0600 while open, even under umask 000", () => {
    const dir = join(tempDir(), "report");
    mkdirSync(dir, { recursive: true, mode: 0o755 });
    const dbPath = dbPathIn(dir);
    const previousUmask = process.umask(0o000);
    try {
      const store = openStore(dbPath);
      // Real writes so the wal carries masked findings at assertion time.
      store.openScan(scanInput());
      store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(dbPath).mode & 0o777).toBe(0o600);
      expect(statSync(`${dbPath}-wal`).mode & 0o777).toBe(0o600);
      expect(statSync(`${dbPath}-shm`).mode & 0o777).toBe(0o600);
    } finally {
      process.umask(previousUmask);
    }
  });

  it("pins wal/shm recreated by the schema read on reopen (umask 000)", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.close();
    stores.splice(0);

    const previousUmask = process.umask(0o000);
    try {
      // An existing db writes nothing on open, yet WAL still recreates
      // -wal/-shm on the first read — they must land 0600 while the db is
      // open, not only after close.
      openStore(dbPath);
      expect(statSync(dbPath).mode & 0o777).toBe(0o600);
      expect(statSync(`${dbPath}-wal`).mode & 0o777).toBe(0o600);
      expect(statSync(`${dbPath}-shm`).mode & 0o777).toBe(0o600);
    } finally {
      process.umask(previousUmask);
    }
  });

  it("pins stale 0644 -wal/-shm left over from a dirty close", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.close();
    stores.splice(0);
    // A killed run can leave sidecars behind with whatever mode they had.
    writeFileSync(`${dbPath}-wal`, "");
    writeFileSync(`${dbPath}-shm`, "");
    chmodSync(`${dbPath}-wal`, 0o644);
    chmodSync(`${dbPath}-shm`, 0o644);

    openStore(dbPath);
    expect(statSync(`${dbPath}-wal`).mode & 0o777).toBe(0o600);
    expect(statSync(`${dbPath}-shm`).mode & 0o777).toBe(0o600);
  });
});

describe("history path safety", () => {
  it("rejects a symlinked database directory", () => {
    const dir = tempDir();
    const realDir = join(dir, "real");
    mkdirSync(realDir, { recursive: true });
    symlinkSync(realDir, join(dir, "link"), "dir");

    expect(() => openHistory(join(dir, "link", "history.db"))).toThrow(
      /unsafe/,
    );
    // The guard must fire before anything is created in the link target.
    expect(readdirSync(realDir)).toEqual([]);
  });

  it("rejects a symlinked db file, dangling or not", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "target.db"), "");
    const dbPath = join(dir, "history.db");
    symlinkSync(join(dir, "target.db"), dbPath);
    expect(() => openHistory(dbPath)).toThrow(/unsafe/);

    // A dangling symlink is invisible to existsSync but not to lstat —
    // creating the file at its target is exactly the bug being closed.
    const dangling = join(dir, "dangling.db");
    symlinkSync(join(dir, "absent.db"), dangling);
    expect(() => openHistory(dangling)).toThrow(/unsafe/);
    expect(existsSync(join(dir, "absent.db"))).toBe(false);
  });

  it("rejects a directory where the db file should be", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "dir.db"));
    expect(() => openHistory(join(dir, "dir.db"))).toThrow(/unsafe/);
  });

  it("rejects a non-regular file (socket) at the db path", async () => {
    // macOS caps a Unix socket path at 104 bytes; the run's nested TMPDIR
    // leaves little room, so the socket gets a short directory and name.
    // A failed bind rejects instead of waiting for "listening" forever.
    const dir = tempDir("s");
    const sockPath = join(dir, "s.db");
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(sockPath, resolve);
    });
    try {
      // A FIFO/socket must be rejected by type before openSync — on a
      // readerless FIFO that open would block forever.
      expect(() => openHistory(sockPath)).toThrow(/unsafe/);
    } finally {
      server.close();
    }
  });

  it("rejects symlinked -wal/-shm sidecars before the db is opened", () => {
    const dir = tempDir();
    const treasure = join(dir, "treasure.txt");
    writeFileSync(treasure, "sensitive");

    const walScan = join(dir, "wal.db");
    writeFileSync(walScan, "");
    symlinkSync(treasure, `${walScan}-wal`);
    expect(() => openHistory(walScan)).toThrow(/unsafe/);

    const shmScan = join(dir, "shm.db");
    writeFileSync(shmScan, "");
    symlinkSync(treasure, `${shmScan}-shm`);
    expect(() => openHistory(shmScan)).toThrow(/unsafe/);
  });

  it("opens a db with a corrupt leftover -wal — committed rows stay readable", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.close();
    stores.splice(0);

    // A dirty close can leave sidecars behind; invalid WAL frames are
    // ignored by SQLite — the observed contract is open succeeds and the
    // committed data survives untouched.
    writeFileSync(`${dbPath}-wal`, Buffer.alloc(4096, 0xab));
    writeFileSync(`${dbPath}-shm`, Buffer.alloc(256, 0xcd));

    const store = openStore(dbPath);
    expect(store.getScan("scan-1")?.status).toBe("running");
    expect(store.schemaVersion()).toBe(HISTORY_SCHEMA_VERSION);
  });
});

describe("openScan / getScan", () => {
  it("round-trips a running scan row", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    expect(store.getScan("scan-1")).toEqual({
      id: "scan-1",
      targetDir: "/repo",
      headSha: undefined,
      startedAt: 1000,
      finishedAt: undefined,
      status: "running",
      streams: ["oss", "pi"],
      configHash: "cfg-1",
      reveal: false,
      progressDone: 0,
      progressTotal: 3,
      summary: undefined,
    });
  });

  it("returns undefined for an unknown scan", () => {
    const store = openStore(dbPathIn(tempDir()));
    expect(store.getScan("nope")).toBeUndefined();
  });

  it("persists headSha and reveal", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ headSha: "deadbeef", reveal: true }));
    const scan = store.getScan("scan-1");
    expect(scan?.headSha).toBe("deadbeef");
    expect(scan?.reveal).toBe(true);
  });
});

describe("completedKeys", () => {
  it("round-trips the resume ledger across reopen", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.recordGroup(
      "scan-1",
      completedGroup({ resumeKeys: ["h|oss", "h|pi", "path:x.bin|oss"] }),
    );
    first.close();
    stores.splice(0);

    const second = openStore(dbPath);
    expect(second.completedKeys("scan-1")).toEqual(
      new Set(["h|oss", "h|pi", "path:x.bin|oss"]),
    );
  });
});

describe("updateProgress / finishScan", () => {
  it("records live progress and the terminal summary", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.updateProgress("scan-1", 2, 3);
    expect(store.getScan("scan-1")).toEqual(
      expect.objectContaining({ progressDone: 2, progressTotal: 3 }),
    );

    const summary = { counts: { findings: 1 } };
    store.finishScan("scan-1", "stopped-deadline", summary, 2000);
    expect(store.getScan("scan-1")).toEqual(
      expect.objectContaining({
        status: "stopped-deadline",
        finishedAt: 2000,
        summary,
      }),
    );
  });

  it("stores the per-stream snapshot in the same write", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const snapshot = JSON.stringify({
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      streamActivity: { agw: 42 },
    });
    expect(store.updateProgress("scan-1", 1, 3, undefined, snapshot)).toBe(
      true,
    );
    expect(store.getScan("scan-1")?.progress).toEqual(JSON.parse(snapshot));
  });

  it("reads a row without a snapshot as undefined", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.updateProgress("scan-1", 1, 3);
    expect(store.getScan("scan-1")?.progress).toBeUndefined();
  });

  it("clears the snapshot on resume", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.updateProgress(
      "scan-1",
      1,
      3,
      undefined,
      JSON.stringify({
        perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
        streamActivity: { agw: 42 },
      }),
    );
    store.finishScan("scan-1", "stopped-manual", undefined, 2000);
    store.resumeScan("scan-1", { startedAt: 3000 });
    expect(store.getScan("scan-1")?.progress).toBeUndefined();
  });
});

describe("listScans", () => {
  it("returns scans newest-first with pagination", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ id: "s1", startedAt: 1000 }));
    store.openScan(scanInput({ id: "s2", startedAt: 2000 }));
    store.openScan(scanInput({ id: "s3", startedAt: 3000 }));

    expect(store.listScans({ limit: 2, offset: 0 }).map((s) => s.id)).toEqual([
      "s3",
      "s2",
    ]);
    expect(store.listScans({ limit: 2, offset: 2 }).map((s) => s.id)).toEqual([
      "s1",
    ]);
  });

  it("filters by targetDir", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ id: "s1", targetDir: "/a", startedAt: 1 }));
    store.openScan(scanInput({ id: "s2", targetDir: "/b", startedAt: 2 }));

    const scans = store.listScans({ limit: 10, offset: 0, targetDir: "/a" });
    expect(scans.map((s) => s.id)).toEqual(["s1"]);
  });
});

describe("resume with a rebased fingerprint", () => {
  it("moves the scan to the new fingerprint, leaves old rows and keys unchanged", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const sha = "a".repeat(64);
    const key = `${sha}|oss`;
    store.recordGroup(
      "scan-1",
      completedGroup({ sha256: sha, findings: [finding()], resumeKeys: [key] }),
    );
    store.finishScan("scan-1", "stopped-manual", undefined, 2000);
    const request = {
      v: 1 as const,
      streams: ["oss" as const],
      maxFileBytes: 1,
      inputHashes: { internalDomains: "d", roster: "r", customSpecs: "c" },
      detectors: ["oss@2"],
      piMode: "triage" as const,
    };

    const runId = store.resumeScan("scan-1", {
      rebase: { configHash: "cfg-2", request },
    });

    const rebased = store.getScan("scan-1");
    expect(rebased?.configHash).toBe("cfg-2");
    expect(rebased?.request?.detectors).toEqual(["oss@2"]);
    const runs = store.scanRuns("scan-1");
    expect(runs.find((r) => r.id === runId)?.inputFp).toBe("cfg-2");
    expect(runs[0]?.inputFp).toBe("cfg-1");
    expect(store.findings("scan-1")).toEqual([finding()]);
    expect(store.completedKeys("scan-1")).toEqual(new Set([key]));
    expect(
      store.storedResultsForStream("scan-1", "oss", {
        inputFp: "cfg-2",
      }).size,
    ).toBe(0);
  });
});

describe("reopen", () => {
  it("keeps scans, findings, files and keys across a restart", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    first.finishScan("scan-1", "completed", { ok: true }, 5000);
    first.close();
    stores.splice(0);

    const second = openStore(dbPath);
    expect(second.getScan("scan-1")?.status).toBe("completed");
    expect(second.findings("scan-1")).toEqual([finding()]);
    expect(second.files("scan-1")).toHaveLength(1);
    expect(second.completedKeys("scan-1").size).toBe(1);
    expect(second.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
  });
});
