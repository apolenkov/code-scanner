import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  DetectorId,
  FileVerdict,
  Finding,
  GroupCompleted,
  PiFindingReview,
  SkipReason,
} from "@codescan/core";
import {
  FINDING_ENGINE_IDS,
  FINDING_RULE_IDS,
  pathSetFingerprint,
} from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  GroupStreamStatus,
  HistoryStore,
  OpenScanInput,
} from "./history-store.js";
import {
  defaultHistoryPath,
  HISTORY_SCHEMA_VERSION,
  openHistory,
} from "./index.js";

const dirs: string[] = [];
const stores: HistoryStore[] = [];

const tempDir = (prefix = "code-scanner-history-test-"): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

const openStore = (dbPath: string): HistoryStore => {
  const store = openHistory(dbPath);
  stores.push(store);
  return store;
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "0123456789abcdef",
  paths: ["src/a.ts"],
  kind: "credential-secret",
  detectors: ["oss"],
  severity: "high",
  span: { startLine: 3, endLine: 5 },
  excerpt: "AK…LE [20]",
  confidence: "high",
  detectorVersion: "oss@1.0.0",
  ...over,
});

const PI_REVIEW: PiFindingReview = {
  sourceId: "laya:src/a.ts:1:personal",
  findingId: "0123456789abcdef",
  sourceDetector: "laya",
  verdict: "dispute",
  reason: "wrong-kind",
  span: { startLine: 3, endLine: 5 },
  provenance: {
    providerId: "openai",
    modelId: "qwen3.8",
    modelRevision: "unknown",
    routeFingerprint: "route:prod-a",
    detectorVersion: "pi@1.0.0",
    contractVersion: "pi-review-v1",
  },
};

interface GroupSpec {
  readonly paths?: readonly string[];
  readonly sha256?: string;
  readonly skippedReason?: "size" | "binary";
  readonly findings?: readonly Finding[];
  readonly perStream?: readonly (readonly [DetectorId, GroupStreamStatus])[];
  readonly errorCode?: string;
  readonly resumeKeys?: readonly string[];
  readonly piStatus?: GroupCompleted["scan"]["piStatus"];
  readonly piReason?: GroupCompleted["scan"]["piReason"];
  readonly piSelectionReason?: GroupCompleted["scan"]["piSelectionReason"];
}

const completedGroup = (spec: GroupSpec = {}): GroupCompleted => {
  const paths = spec.paths ?? ["src/a.ts"];
  const sha256 = spec.sha256 ?? "a".repeat(64);
  const canonicalPath = paths[0] ?? "src/a.ts";
  return {
    sha256,
    paths,
    scan: {
      group: {
        canonical: {
          path: canonicalPath,
          absPath: `/repo/${canonicalPath}`,
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        },
        members: paths.map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        })),
        paths,
        ...(spec.skippedReason === undefined
          ? {}
          : { skippedReason: spec.skippedReason }),
      },
      findings: spec.findings ?? [],
      errorCode: spec.errorCode,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      ...(spec.piStatus === undefined ? {} : { piStatus: spec.piStatus }),
      ...(spec.piReason === undefined ? {} : { piReason: spec.piReason }),
      ...(spec.piSelectionReason === undefined
        ? {}
        : { piSelectionReason: spec.piSelectionReason }),
      perStream: new Map(spec.perStream ?? [["oss", "checked"]]),
    },
    resumeKeys: spec.resumeKeys ?? [`${sha256}|oss`],
  };
};

const scanInput = (over: Partial<OpenScanInput> = {}): OpenScanInput => ({
  id: "scan-1",
  targetDir: "/repo",
  streams: ["oss", "pi"],
  configHash: "cfg-1",
  reveal: false,
  total: 3,
  startedAt: 1000,
  ...over,
});

const dbPathIn = (dir: string): string => join(dir, "history.db");

/** Wraps DatabaseSync.prepare so every .get() on the stored-findings
 * probe (the EXISTS/json_each statement) is counted — the expensive
 * scan must stay off the common verdict paths. Must run before
 * openStore: statements are prepared inside openHistory. */
const countProbeRuns = (): (() => number) => {
  let runs = 0;
  const original = Reflect.get(DatabaseSync.prototype, "prepare");
  vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    const stmt = original.call(this, sql);
    if (!sql.includes("SELECT EXISTS") || !sql.includes("json_each")) {
      return stmt;
    }
    return new Proxy(stmt, {
      get: (target, prop) => {
        const value: unknown = Reflect.get(target, prop);
        return prop === "get" && typeof value === "function"
          ? (...args: readonly unknown[]) => {
              runs += 1;
              return Reflect.apply(value, target, args) as unknown;
            }
          : value;
      },
    });
  });
  return () => runs;
};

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

describe("recordGroup", () => {
  it("persists findings, files and resume keys in one go", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ engines: ["fio"] })],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.findings("scan-1")).toEqual([finding({ engines: ["fio"] })]);
    expect(store.files("scan-1")).toEqual([
      {
        path: "src/a.ts",
        sha256: "a".repeat(64),
        verdict: "flagged",
        skipReason: undefined,
        streams: new Map([["oss", "checked"]]),
      },
    ]);
    expect(store.completedKeys("scan-1")).toEqual(
      new Set([`${"a".repeat(64)}|oss`]),
    );
  });

  it("persists per-path Pi state and Pi reviews, and no Laya assessment", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const sha256 = "d".repeat(64);
    const sourceFinding = finding({
      detectors: ["agw"],
      piReviews: [PI_REVIEW],
    });
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["src/a.ts", "src/copy.ts"],
        sha256,
        findings: [sourceFinding],
        perStream: [["pi", "checked"]],
        piSelectionReason: "full-mode",
        piStatus: "checked",
        piReason: "full-mode",
        resumeKeys: [`${sha256}|pi`],
      }),
      { runId },
    );

    expect(store.files("scan-1")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "src/a.ts",
          piStatus: "checked",
          piReason: "full-mode",
        }),
        expect.objectContaining({
          path: "src/copy.ts",
          piStatus: "checked",
          piReason: "full-mode",
        }),
      ]),
    );
    expect(store.findings("scan-1")).toEqual([sourceFinding]);
    const raw = new DatabaseSync(dbPath);
    try {
      expect(
        raw.prepare("SELECT COUNT(*) AS n FROM laya_assessments").get()?.n,
      ).toBe(0);
    } finally {
      raw.close();
    }

    const pi = store.storedResultsForStream("scan-1", "pi", {
      inputFp: "cfg-1",
    });
    expect(pi.get(`${sha256}|pi`)?.piReviews).toEqual([PI_REVIEW]);
    expect(readFileSync(dbPath).toString("utf8")).not.toContain(
      "UNMASKED_SOURCE_CONTEXT",
    );
  });

  it("unions engine provenance across repeated writes of a stable finding", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ engines: ["fio"] })] }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ engines: ["gitleaks"] })] }),
    );
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));

    expect(store.findings("scan-1")[0]?.engines).toEqual(["fio", "gitleaks"]);
  });

  it("persists new duplicate paths when a stable finding is replayed on resume", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    store.openScan(scanInput({ streams: ["oss", "agw"] }));
    const original = finding({ engines: ["gitleaks"] });
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [original],
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
      }),
    );
    const paths = ["src/a.ts", "src/copy.ts"];
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths,
        findings: [{ ...original, paths }],
        perStream: [
          ["oss", "checked"],
          ["agw", "checked"],
        ],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );
    const reopened = openStore(dbPath);
    expect(reopened.consolidatedFindings("scan-1")).toEqual([
      { ...original, paths },
    ]);
    const files = reopened.consolidatedFiles("scan-1");
    for (const path of paths) {
      expect(files.find((file) => file.path === path)).toMatchObject({
        path,
        verdict: "flagged",
        findingIds: [original.id],
      });
    }
  });

  it("is idempotent — replaying the same group adds nothing", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const group = completedGroup({ findings: [finding()] });
    store.recordGroup("scan-1", group);
    store.recordGroup("scan-1", group);

    expect(store.findings("scan-1")).toHaveLength(1);
    expect(store.files("scan-1")).toHaveLength(1);
    expect(store.completedKeys("scan-1").size).toBe(1);
  });

  it("derives file verdicts: clean, skipped, error", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["clean.ts"],
        sha256: "b".repeat(64),
        resumeKeys: [`${"b".repeat(64)}|oss`],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        resumeKeys: ["path:big.bin|oss"],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["bad.ts"],
        sha256: "c".repeat(64),
        errorCode: "OSS_FAILED",
        resumeKeys: [`${"c".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      {
        path: "bad.ts",
        sha256: "c".repeat(64),
        verdict: "error",
        skipReason: undefined,
        errorCode: "OSS_FAILED",
        streams: new Map([["oss", "checked"]]),
      },
      {
        path: "big.bin",
        sha256: "",
        verdict: "skipped",
        skipReason: "size",
        errorCode: undefined,
        streams: new Map([["oss", "skipped"]]),
      },
      {
        path: "clean.ts",
        sha256: "b".repeat(64),
        verdict: "clean",
        skipReason: undefined,
        errorCode: undefined,
        streams: new Map([["oss", "checked"]]),
      },
    ]);
  });

  it("persists skipped(detector-skip) when a stream skipped the group", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // oss checked clean, pi skipped (cap/gate) — buildVerdicts reports
    // skipped(detector-skip); the file row must match, not claim clean.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [
          ["oss", "checked"],
          ["pi", "skipped"],
        ],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "skipped",
        skipReason: "detector-skip",
      }),
    ]);
  });

  it("keeps the read-phase reason on a pseudo-group with skipped streams", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Oversized file: oss took it (scansSkipped), agw/pi declined — the
    // verdict stays skipped(size), never detector-skip and never clean.
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        perStream: [
          ["oss", "checked"],
          ["agw", "skipped"],
          ["pi", "skipped"],
        ],
        resumeKeys: ["path:big.bin|oss"],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "skipped",
        skipReason: "size",
        streams: new Map([
          ["oss", "skipped"],
          ["agw", "skipped"],
          ["pi", "skipped"],
        ]),
      }),
    ]);
  });

  it("persists a Pi technical skip as detector-skip and keeps full-mode files clean", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // A technical skip is not clean (spec finding-model).
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["capped.ts"],
        sha256: "f".repeat(64),
        perStream: [
          ["oss", "checked"],
          ["agw", "checked"],
          ["laya", "checked"],
        ],
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        piSelectionReason: "full-mode",
        resumeKeys: [`${"f".repeat(64)}|oss`],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["ok.ts"],
        sha256: "0".repeat(64),
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        piStatus: "checked",
        piReason: "full-mode",
        piSelectionReason: "full-mode",
        resumeKeys: [`${"0".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "capped.ts",
        verdict: "skipped",
        skipReason: "detector-skip",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        piSelectionReason: "full-mode",
      }),
      expect.objectContaining({
        path: "ok.ts",
        verdict: "clean",
        skipReason: undefined,
        piStatus: "checked",
        piReason: "full-mode",
      }),
    ]);
  });

  it("keeps error, flagged and read reasons ahead of a technical-skip pi state", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // spec finding-model precedence: error and flagged win over the pi
    // decision; a pseudo-group keeps its read-phase reason (a technical
    // skip stays technical — it is not a selection outcome).
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["bad.ts"],
        sha256: "c".repeat(64),
        perStream: [["oss", "error"]],
        errorCode: "oss-boom",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        resumeKeys: [],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["hot.ts"],
        sha256: "d".repeat(64),
        findings: [finding({ paths: ["hot.ts"] })],
        perStream: [["oss", "checked"]],
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        resumeKeys: [`${"d".repeat(64)}|oss`],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        resumeKeys: ["path:big.bin|oss"],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "bad.ts",
        verdict: "error",
        skipReason: undefined,
        errorCode: "oss-boom",
      }),
      expect.objectContaining({
        path: "big.bin",
        verdict: "skipped",
        skipReason: "size",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
      }),
      expect.objectContaining({
        path: "hot.ts",
        verdict: "flagged",
        skipReason: undefined,
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
      }),
    ]);
  });

  it("converges a skipped row to clean when a resume re-checks the stream", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: the only stream was gated/skipped — skipped row, no key.
    store.recordGroup(
      "scan-1",
      completedGroup({ perStream: [["pi", "skipped"]], resumeKeys: [] }),
    );
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "skipped",
        skipReason: "detector-skip",
      }),
    ]);
    // Resume: pi now checks the group — the verdict follows the merged
    // stream map instead of staying skipped forever.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["pi", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "clean",
        skipReason: undefined,
        streams: new Map([["pi", "checked"]]),
      }),
    ]);
  });

  it("converges an error row to clean when a resume re-checks the stream", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "oss-boom",
        perStream: [["oss", "error"]],
        resumeKeys: [],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean", skipReason: undefined }),
    ]);
  });

  it("upgrades a file to flagged when a later emission brings findings", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // First run: only the oss stream checked the group, nothing found.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [],
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    // Resume with the same scan id: the pi stream now checks the group
    // and finds something — the file row must not stay "clean".
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ detectors: ["pi"], detectorVersion: "pi@1" })],
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        resumeKeys: [`${"a".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "flagged" }),
    ]);
    expect(store.completedKeys("scan-1")).toEqual(
      new Set([`${"a".repeat(64)}|oss`, `${"a".repeat(64)}|pi`]),
    );
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("upgrades an error verdict to flagged when a resume brings findings", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // First run: the only stream errored → the group lands as "error".
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    // Resume re-checked the stream and produced findings — the file row
    // must converge to "flagged", not stay "error" forever.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ detectors: ["agw"], detectorVersion: "p@1" })],
        perStream: [["agw", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "flagged" }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("persists the group error code in files.error_code", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "error",
        errorCode: "agw-deadline",
      }),
    ]);
  });

  it("keeps the stored error code while a merged stream stays errored", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: agw errors → row error(agw-deadline).
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    // Night two: an emission for a different stream carries no errorCode
    // of its own; the merged map still has agw errored — the row keeps
    // both the verdict and the code.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "error",
        errorCode: "agw-deadline",
      }),
    ]);
  });

  it("clears error_code when the row converges off error", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["agw", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean", errorCode: undefined }),
    ]);
  });

  it("stores error when one emission carries both findings and a stream error", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // oss flagged a credential while agw timed out in the same emission:
    // buildVerdicts reports "error" (errorCode beats findingIds), so the
    // file row must match — the findings still persist underneath.
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        findings: [finding({ detectors: ["oss"], detectorVersion: "o@1" })],
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error" }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("a clean same-SHA recheck of the same stream supersedes its partial finding and keeps other streams", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const sha = "a".repeat(64);
    const partial = finding({ id: "partial-finding", engines: ["fio"] });
    const key = `${sha}|oss:fio`;
    const firstRun = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");

    // A mixed invalid response remains visible, but does not complete the
    // subset stream and therefore cannot become resume evidence.
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        errorCode: "finding-invalid",
        findings: [partial],
        perStream: [["oss", "error"]],
        resumeKeys: [],
      }),
      { runId: firstRun },
    );
    expect(
      store.completedKeysForStream("scan-1", "oss:fio", {
        inputFp: "cfg-1",
        detectorFp: "oss@1",
      }),
    ).toEqual(new Set());
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error" }),
    ]);
    store.finishScanRun(firstRun, { status: "failed" });

    // Another stream's finding on the same bytes must survive the recheck.
    const other = finding({
      id: "other-stream-finding",
      detectors: ["agw"],
      detectorVersion: "p@1",
    });
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        findings: [other],
        perStream: [["agw", "checked"]],
        resumeKeys: [`${sha}|agw`],
      }),
    );

    // The clean recheck of the SAME stream+sha supersedes its partial
    // finding in the consolidated view; the raw row stays auditable.
    const retryRun = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        perStream: [["oss", "checked"]],
        resumeKeys: [key],
      }),
      { runId: retryRun },
    );
    store.finishScanRun(retryRun, { status: "completed" });

    expect(
      store.completedKeysForStream("scan-1", "oss:fio", {
        inputFp: "cfg-1",
        detectorFp: "oss@1",
      }),
    ).toEqual(new Set([key]));
    expect(store.consolidatedFindings("scan-1").map((f) => f.id)).toEqual([
      "other-stream-finding",
    ]);
    expect(
      store
        .findings("scan-1")
        .map((f) => f.id)
        .sort(),
    ).toEqual(["other-stream-finding", "partial-finding"]);
    expect(store.consolidatedFiles("scan-1")[0]?.findingIds).toEqual([
      "other-stream-finding",
    ]);
  });

  it.each([
    { source: "gitleaks", rechecked: "fio", retained: true },
    { source: "fio", rechecked: "gitleaks", retained: true },
    { source: "gitleaks", rechecked: "gitleaks", retained: false },
    { source: "fio", rechecked: "fio", retained: false },
  ] as const)(
    "keeps scan-run $source findings when only $rechecked is checked",
    ({ source, rechecked, retained }) => {
      const store = openStore(dbPathIn(tempDir()));
      store.openScan(scanInput({ streams: ["oss"] }));
      const sha = "a".repeat(64);
      const original = finding({
        engines: [source],
        kind: source === "fio" ? "person-name" : "credential-secret",
      });
      store.recordGroup(
        "scan-1",
        completedGroup({
          findings: [original],
          perStream: [["oss", "checked"]],
          resumeKeys: [`${sha}|oss:${source}`],
        }),
      );
      const runId = store.openStreamRun(
        "scan-1",
        `oss:${rechecked}`,
        "oss@1",
        "cfg-1",
      );
      store.recordGroup(
        "scan-1",
        completedGroup({
          perStream: [["oss", "checked"]],
          resumeKeys: [`${sha}|oss:${rechecked}`],
        }),
        { runId },
      );
      store.finishScanRun(runId, { status: "completed" });
      expect(store.consolidatedFindings("scan-1").map((f) => f.id)).toEqual(
        retained ? [original.id] : [],
      );
      expect(store.consolidatedFiles("scan-1")[0]?.verdict).toBe(
        retained ? "flagged" : "clean",
      );
    },
  );

  it("a clean same-SHA recheck leaves the file clean when no other stream flagged it", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const sha = "a".repeat(64);
    const key = `${sha}|oss:fio`;
    const run1 = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        errorCode: "finding-invalid",
        findings: [finding({ id: "partial-finding", engines: ["fio"] })],
        perStream: [["oss", "error"]],
        resumeKeys: [],
      }),
      { runId: run1 },
    );
    store.finishScanRun(run1, { status: "failed" });
    const run2 = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        perStream: [["oss", "checked"]],
        resumeKeys: [key],
      }),
      { runId: run2 },
    );
    expect(store.consolidatedFindings("scan-1")).toEqual([]);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean" }),
    ]);
  });

  it("clears a stale error to flagged when a resume succeeds over stored findings", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: findings stored AND a agw error → row "error" (matches
    // the run's files[] verdict).
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        findings: [finding({ detectors: ["oss"], detectorVersion: "o@1" })],
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error" }),
    ]);
    // Night two: agw re-checked clean. The merged stream map has no
    // error left — the already-persisted finding now flags the file.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [
          ["oss", "checked"],
          ["agw", "checked"],
        ],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "flagged", skipReason: undefined }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("stores error over a previously flagged row when a retry emission errors", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    // A later emission re-runs a stream that now fails: the current
    // errorCode still wins over the stored finding — same precedence as
    // buildVerdicts — so the row converges to "error", findings kept.
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
        resumeKeys: [],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error", skipReason: undefined }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("merges streams_json across emissions — later emission wins per stream", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    // Resume with a newly added stream emits the group again — its row
    // must accumulate both streams' outcomes, not keep only the first map.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ detectors: ["pi"], detectorVersion: "pi@1" })],
        perStream: [["pi", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "flagged",
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
    ]);
  });

  it("resets prior stream coverage when the file content changes", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss", "pi", "agw"] }));
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "a".repeat(64),
        findings: [finding({ detectors: ["oss"] })],
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
      }),
    );

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "b".repeat(64),
        findings: [
          finding({ detectors: ["agw"], detectorVersion: "agw@1.0.0" }),
        ],
        perStream: [["agw", "checked"]],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        sha256: "b".repeat(64),
        verdict: "flagged",
        streams: new Map<DetectorId, GroupStreamStatus>([["agw", "checked"]]),
      }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(2);
    expect(store.consolidatedFindings("scan-1")).toEqual([
      expect.objectContaining({
        id: "0123456789abcdef",
        detectors: ["agw"],
        detectorVersion: "agw@1.0.0",
      }),
    ]);
    expect(store.staleFindingsCount("scan-1")).toBe(1);
  });

  it("stores '…' instead of the excerpt on reveal scans", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ reveal: true }));
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ excerpt: "plaintext-secret" })] }),
    );

    const findings = store.findings("scan-1");
    expect(findings).toHaveLength(1);
    expect(findings[0]?.excerpt).toBe("…");
    // The store keeps the finding's metadata — only the excerpt degrades.
    expect(findings[0]?.detectorVersion).toBe("oss@1.0.0");
  });

  it("keeps every shared engine/rule id through conflict-merge (constants parity)", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Write bare, then re-emit carrying the id — the ON CONFLICT union
    // keeps it only if the write-side IN-list tracks the shared
    // constants; a literal stale list would silently drop a new id.
    for (const engine of FINDING_ENGINE_IDS) {
      const id = `engine-${engine}`;
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id })] }),
      );
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id, engines: [engine] })] }),
      );
      expect(
        store.findings("scan-1").find((f) => f.id === id)?.engines,
      ).toEqual([engine]);
    }
    for (const ruleId of FINDING_RULE_IDS) {
      const id = `rule-${ruleId}`;
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id })] }),
      );
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id, ruleId })] }),
      );
      expect(store.findings("scan-1").find((f) => f.id === id)?.ruleId).toBe(
        ruleId,
      );
    }
  });

  it("throws on an unknown scan id", () => {
    const store = openStore(dbPathIn(tempDir()));
    expect(() => store.recordGroup("ghost", completedGroup())).toThrow(
      /unknown scan/,
    );
  });
});

describe("recordReadVerdicts", () => {
  const readSkipped = (path: string, reason: SkipReason): FileVerdict => ({
    path,
    verdict: "skipped",
    reason,
    findingIds: [],
  });

  it("avoids the stored-findings probe for a new read-phase row", () => {
    const probeRuns = countProbeRuns();
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordReadVerdicts("scan-1", [readSkipped("link.ts", "symlink")]);

    expect(probeRuns()).toBe(0);
  });

  it("persists read-phase skipped/error rows with every stream skipped", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordReadVerdicts("scan-1", [
      {
        path: "gone.txt",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);

    // The files never reached a detector — every enabled stream reads
    // "skipped", mirroring the coverage counters; no resume keys exist
    // (nothing ran, nothing to re-run).
    expect(store.files("scan-1")).toEqual([
      {
        path: "gone.txt",
        sha256: "",
        piStatus: "technical-skip",
        piReason: "file-excluded",
        verdict: "error",
        skipReason: undefined,
        errorCode: "file-read-failed",
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "skipped"],
          ["pi", "skipped"],
        ]),
      },
      {
        path: "link.ts",
        sha256: "",
        piStatus: "technical-skip",
        piReason: "file-excluded",
        verdict: "skipped",
        skipReason: "symlink",
        errorCode: undefined,
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "skipped"],
          ["pi", "skipped"],
        ]),
      },
    ]);
    expect(store.completedKeys("scan-1")).toEqual(new Set());
    expect(store.findings("scan-1")).toEqual([]);
  });

  it("is idempotent — replaying the same batch rewrites identical rows", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const batch: readonly FileVerdict[] = [
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
      },
    ];
    store.recordReadVerdicts("scan-1", batch);
    store.recordReadVerdicts("scan-1", batch);

    expect(store.files("scan-1")).toHaveLength(1);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "skipped", skipReason: "symlink" }),
    ]);
  });

  it("keeps the read reason over a pi technical-skip state", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Excluded before grouping: the read verdict stays skipped(size)
    // while the pi columns carry the technical skip (spec
    // scan-orchestration: a technical skip is not a selection decision).
    store.recordReadVerdicts("scan-1", [
      {
        path: "huge.bin",
        verdict: "skipped",
        reason: "size",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "huge.bin",
        verdict: "skipped",
        skipReason: "size",
        piStatus: "technical-skip",
        piReason: "file-excluded",
      }),
    ]);
  });

  it("keeps a checked pi when a resumed run without pi fails to read the file", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));
    const path = "checked.ts";
    const runId = store.openStreamRun("scan-1", "pi", "pi@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: [path],
        piStatus: "checked",
        perStream: [["pi", "checked"]],
        resumeKeys: [],
      }),
      { runId },
    );
    store.finishScanRun(runId, { status: "completed", markStream: "pi" });
    expect(store.files("scan-1")[0]?.streams.get("pi")).toBe("checked");

    // The resume re-reads the path with the oss stream only. The read
    // fails, so the write carries no pi verdict of its own.
    store.resumeScan("scan-1", { startedAt: 2000 });
    store.recordReadVerdicts("scan-1", [
      { path, verdict: "error", code: "file-read-failed", findingIds: [] },
      {
        path: "new.ts",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
      },
    ]);

    const files = store.files("scan-1");
    const row = files.find((file) => file.path === path);
    expect(row?.verdict).toBe("error");
    expect(row?.piStatus).toBe("checked");
    expect(row?.streams.get("pi")).toBe("checked");
    const fresh = files.find((file) => file.path === "new.ts");
    expect(fresh?.verdict).toBe("error");
    expect(fresh?.streams.has("pi")).toBe(false);
  });

  it("keeps a stored Pi state when a run without Pi re-reads the path", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const link = readSkipped("link.ts", "symlink");
    // A run without Pi records no Pi state; a Pi run stamps the
    // exclusion; a stream added later without Pi re-reads the path and
    // must not erase it (spec dashboard-history).
    store.recordReadVerdicts("scan-1", [link]);
    store.recordReadVerdicts("scan-1", [
      { ...link, piStatus: "technical-skip", piReason: "file-excluded" },
    ]);
    store.recordReadVerdicts("scan-1", [link]);

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "link.ts",
        skipReason: "symlink",
        piStatus: "technical-skip",
        piReason: "file-excluded",
      }),
    ]);
  });

  it("converges a read-phase row when the path later completes a group", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: the file was absent from the worktree.
    store.recordReadVerdicts("scan-1", [
      {
        path: "gone.txt",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
      },
    ]);
    // Night two: it exists again and scans clean — the row converges,
    // the stale error code clears and the "" sha256 picks up the real
    // hash the group emission carries.
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["gone.txt"],
        sha256: "d".repeat(64),
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        resumeKeys: [`${"d".repeat(64)}|oss`, `${"d".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "gone.txt",
        sha256: "d".repeat(64),
        verdict: "clean",
        errorCode: undefined,
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
    ]);
  });

  it("keeps a flagged row flagged under a later read-phase skip", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: the file was scanned and flagged.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding()],
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    // Night two: it became a symlink — findings are never deleted, so the
    // row stays flagged; the streams map reflects this run's skip.
    store.recordReadVerdicts("scan-1", [
      {
        path: "src/a.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "src/a.ts",
        verdict: "flagged",
        skipReason: undefined,
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "skipped"],
          ["pi", "skipped"],
        ]),
      }),
    ]);
  });

  it("throws on an unknown scan id", () => {
    const store = openStore(dbPathIn(tempDir()));
    expect(() =>
      store.recordReadVerdicts("ghost", [readSkipped("x.ts", "symlink")]),
    ).toThrow(/unknown scan/);
  });
});

describe("stored-findings probe", () => {
  it("never runs the json_each probe for clean, skipped or flagged rows", () => {
    const probeRuns = countProbeRuns();
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({ paths: ["clean.ts"], sha256: "b".repeat(64) }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        perStream: [["oss", "skipped"]],
        resumeKeys: [],
      }),
    );
    const flaggedGroup = completedGroup({
      paths: ["flag.ts"],
      sha256: "c".repeat(64),
      findings: [finding({ paths: ["flag.ts"] })],
      resumeKeys: [`${"c".repeat(64)}|oss`],
    });
    store.recordGroup("scan-1", flaggedGroup);
    // A replay over the now-flagged row — the stored verdict answers.
    store.recordGroup("scan-1", flaggedGroup);

    expect(probeRuns()).toBe(0);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ path: "big.bin", verdict: "skipped" }),
      expect.objectContaining({ path: "clean.ts", verdict: "clean" }),
      expect.objectContaining({ path: "flag.ts", verdict: "flagged" }),
    ]);
  });

  it("probes only when a prior error row may hide stored findings", () => {
    const probeRuns = countProbeRuns();
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Writing an error row probes nothing — there is no prior row.
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    expect(probeRuns()).toBe(0);
    // The retried-and-cleared emission is the one case that must look:
    // findings stored under the error verdict decide flagged vs clean.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["agw", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(probeRuns()).toBe(1);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean" }),
    ]);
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

describe("storedResultsForStream", () => {
  it("replaces path-dependent resume evidence across A-B-A path sets", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    const sha = "e".repeat(64);
    const pathsA = ["package-lock.json"];
    const pathsB = ["package-lock.json", "zeta.json"];
    const keyFor = (paths: readonly string[]) =>
      `${sha}|paths:${pathSetFingerprint(paths)}|oss`;
    const fp = { inputFp: "cfg-1" };

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        resumeKeys: [keyFor(pathsA), `${sha}|pi`],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([keyFor(pathsA)]);

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsB,
        findings: [],
        resumeKeys: [keyFor(pathsB)],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([keyFor(pathsB)]);
    expect(store.completedKeys("scan-1")).toEqual(
      new Set([keyFor(pathsB), `${sha}|pi`]),
    );
    expect(
      store.storedResultsForStream("scan-1", "oss", fp).get(keyFor(pathsB))
        ?.findings,
    ).toEqual([]);

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        resumeKeys: [keyFor(pathsA)],
      }),
      { runId },
    );
    const restored = store.storedResultsForStream("scan-1", "oss", fp);
    expect([...restored.keys()]).toEqual([keyFor(pathsA)]);
    expect(restored.get(keyFor(pathsA))?.findings).toEqual([
      finding({ paths: pathsA }),
    ]);
    expect(store.completedKeys("scan-1")).toContain(`${sha}|pi`);

    const legacyKey = `${sha}|oss`;
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        resumeKeys: [legacyKey],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([legacyKey]);

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        resumeKeys: [keyFor(pathsA)],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([keyFor(pathsA)]);
    expect(store.completedKeys("scan-1")).toContain(`${sha}|pi`);
  });

  it("restores a verified base scan and subset retry while retaining exact provenance guards", () => {
    const store = openStore(dbPathIn(tempDir()));
    const base = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "a".repeat(64),
        findings: [],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
      { runId: base },
    );
    store.finishScan("scan-1", "completed", {}, 5000);
    const retry = store.openStreamRun("scan-1", "oss", "oss@1", "stream-fp");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "b".repeat(64),
        findings: [],
        resumeKeys: [`${"b".repeat(64)}|oss`],
      }),
      { runId: retry },
    );
    store.finishScanRun(retry, { status: "completed" });
    const fp = {
      inputFp: "stream-fp",
      detectorFp: "oss@1",
      baseInputFp: "cfg-1",
    };
    expect(
      [...store.storedResultsForStream("scan-1", "oss", fp).keys()].sort(),
    ).toEqual([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]);
    expect(
      store.storedResultsForStream("scan-1", "oss", {
        inputFp: fp.inputFp,
        detectorFp: fp.detectorFp,
      }).size,
    ).toBe(0);
    expect(
      store.storedResultsForStream("scan-1", "oss", {
        ...fp,
        baseInputFp: "wrong-base",
      }).size,
    ).toBe(0);
    store.openStreamRun("scan-1", "oss", "oss@1", "changed-stream-fp");
    expect(store.storedResultsForStream("scan-1", "oss", fp).size).toBe(0);
  });

  const SHA_A = "a".repeat(64);
  const SHA_B = "b".repeat(64);
  const SHA_C = "c".repeat(64);

  it("restores findings per <sha>|<streamKey> — stored [] is evidence, missing keys stay absent", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [finding({ engines: ["fio"] })],
        resumeKeys: [`${SHA_A}|oss`],
      }),
      { runId },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["clean.ts"],
        sha256: SHA_B,
        findings: [],
        resumeKeys: [`${SHA_B}|oss`],
      }),
      { runId },
    );

    const results = store.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
    });
    expect([...results.keys()].sort()).toEqual([
      `${SHA_A}|oss`,
      `${SHA_B}|oss`,
    ]);
    // The stored findings come back rehydrated — the run reports them.
    expect(results.get(`${SHA_A}|oss`)?.findings).toEqual([
      finding({ engines: ["fio"] }),
    ]);
    // findings:[] is a checked-and-clean proof — present in the map.
    expect(results.get(`${SHA_B}|oss`)?.findings).toEqual([]);
  });

  it("scopes findings to the producing stream — an oss subset only claims its engines", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [
          finding({ id: "fio-1", engines: ["fio"] }),
          finding({ id: "mixed-1", engines: ["fio", "gitleaks"] }),
          finding({ id: "other-tool-1", engines: ["gitleaks"] }),
          finding({ id: "pi-1", detectors: ["pi"], paths: ["src/a.ts"] }),
        ],
        resumeKeys: [`${SHA_A}|oss:fio`, `${SHA_A}|pi`],
      }),
      { runId },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["gitleaks-only.ts"],
        sha256: SHA_B,
        findings: [finding({ id: "gitleaks-only", engines: ["gitleaks"] })],
        resumeKeys: [`${SHA_B}|oss:fio`],
      }),
      { runId },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["clean.ts"],
        sha256: SHA_C,
        findings: [],
        resumeKeys: [`${SHA_C}|oss:fio`],
      }),
      { runId },
    );

    const fio = store.storedResultsForStream("scan-1", "oss:fio", {
      inputFp: "cfg-1",
    });
    expect(
      fio.get(`${SHA_A}|oss:fio`)?.findings.map((f: Finding) => f.id),
    ).toEqual(["fio-1", "mixed-1"]);
    // A known finding from another engine is filtered; it does not make
    // the fio result ambiguous or turn the key into a miss.
    expect(fio.get(`${SHA_B}|oss:fio`)).toEqual({ findings: [] });
    // An explicitly completed subset with no findings is clean evidence.
    expect(fio.get(`${SHA_C}|oss:fio`)).toEqual({ findings: [] });
    const pi = store.storedResultsForStream("scan-1", "pi", {
      inputFp: "cfg-1",
    });
    expect(pi.get(`${SHA_A}|pi`)?.findings.map((f: Finding) => f.id)).toEqual([
      "pi-1",
    ]);
    // A fingerprint mismatch yields nothing.
    expect(
      store.storedResultsForStream("scan-1", "oss:fio", { inputFp: "other" })
        .size,
    ).toBe(0);
  });

  it.each([
    ["missing engine attribution", undefined],
    ["empty engine attribution", []],
  ])("withholds an OSS subset key when a finding has %s", (_label, engines) => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    const unattributed = finding({
      id: "unattributed-engine",
      ...(engines === undefined ? {} : { engines }),
    });
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [unattributed],
        resumeKeys: [`${SHA_A}|oss:fio`],
      }),
      { runId },
    );

    const results = store.storedResultsForStream("scan-1", "oss:fio", {
      inputFp: "cfg-1",
    });
    expect(results.has(`${SHA_A}|oss:fio`)).toBe(false);
  });

  it("withholds results whose same key was written under changed detector fingerprints", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const firstRun = store.openStreamRun("scan-1", "oss", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [finding({ id: "old-result" })],
        resumeKeys: [`${SHA_A}|oss`],
      }),
      { runId: firstRun },
    );
    store.finishScanRun(firstRun, { status: "completed" });
    const secondRun = store.openStreamRun("scan-1", "oss", "oss@2", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [],
        resumeKeys: [`${SHA_A}|oss`],
      }),
      { runId: secondRun },
    );
    store.finishScanRun(secondRun, { status: "completed" });

    const results = store.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
      detectorFp: "oss@2",
    });
    expect(results.has(`${SHA_A}|oss`)).toBe(false);
  });

  it("does not restore path-only pseudo-group results without a content fence", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        findings: [finding({ paths: ["big.bin"] })],
        resumeKeys: ["path:big.bin|oss"],
      }),
      { runId },
    );

    const results = store.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
    });
    expect(results.has("path:big.bin|oss")).toBe(false);
  });
});

describe("strict row decoding", () => {
  it("a corrupt file stream-map key fails the read with a safe error", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const runId = store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup(), { runId });
    store.close();
    stores.splice(stores.indexOf(store), 1);

    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(`UPDATE files SET streams_json = '{"oss;drop":"checked"}'`)
      .run();
    raw.close();

    const reopened = openStore(dbPath);
    expect(() => reopened.files("scan-1")).toThrow(/invalid id/);
  });

  it("a span row with an extra field fails the read — tampered spans never reach a report", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ piReviews: [PI_REVIEW] })] }),
      { runId },
    );
    store.close();
    stores.splice(stores.indexOf(store), 1);

    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(
        `UPDATE findings SET span_json = '{"startLine":1,"endLine":1,"text":"leak"}'
         WHERE scan_id = 'scan-1'`,
      )
      .run();
    raw.close();
    const reopened = openStore(dbPath);
    expect(() => reopened.findings("scan-1")).toThrow(/invalid span/);
    reopened.close();
    stores.splice(stores.indexOf(reopened), 1);

    // Same for the span inside a stored Pi review.
    const rawReview = new DatabaseSync(dbPath);
    rawReview
      .prepare(
        `UPDATE findings SET span_json = NULL,
           pi_reviews_json = json_set(pi_reviews_json, '$[0].span.text', 'leak')
         WHERE scan_id = 'scan-1'`,
      )
      .run();
    rawReview.close();
    expect(() => openStore(dbPath).findings("scan-1")).toThrow(
      /invalid Pi reviews/,
    );
  });

  it("a corrupt span row fails the read with a safe error — findings never reach a report", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const runId = store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }), {
      runId,
    });
    store.close();
    stores.splice(stores.indexOf(store), 1);

    // Tamper with the persisted span — an inverted range must not
    // decode back into a valid Finding.
    const raw = new DatabaseSync(dbPath);
    raw
      .prepare(
        `UPDATE findings SET span_json = '{"startLine":9,"endLine":2}'
         WHERE scan_id = 'scan-1'`,
      )
      .run();
    raw.close();

    const reopened = openStore(dbPath);
    expect(() => reopened.findings("scan-1")).toThrow(/invalid span/);
    expect(() =>
      reopened.storedResultsForStream("scan-1", "oss", { inputFp: "cfg-1" }),
    ).toThrow(/invalid span/);
  });

  it.each([
    [
      "detector_version",
      `UPDATE findings SET detector_version = 'oss@1
oops' WHERE scan_id = 'scan-1'`,
      /detector_version is invalid/,
    ],
    [
      "detector_ids_json",
      `UPDATE findings SET detector_ids_json = '["oss;drop"]'
       WHERE scan_id = 'scan-1'`,
      /detector_ids_json has an invalid id/,
    ],
    [
      "engines_json",
      `UPDATE findings SET engines_json = '["mystery"]'
       WHERE scan_id = 'scan-1'`,
      /engines_json holds unexpected/,
    ],
  ])(
    "a corrupt %s row fails the read with a safe error",
    (_column, sql, pattern) => {
      const dbPath = dbPathIn(tempDir());
      const store = openStore(dbPath);
      const runId = store.openScan(scanInput());
      store.recordGroup("scan-1", completedGroup({ findings: [finding()] }), {
        runId,
      });
      store.close();
      stores.splice(stores.indexOf(store), 1);

      // Untrusted persisted fields must not decode into a Finding —
      // control characters and non-token ids are corruption.
      const raw = new DatabaseSync(dbPath);
      raw.prepare(sql).run();
      raw.close();

      const reopened = openStore(dbPath);
      expect(() => reopened.findings("scan-1")).toThrow(pattern);
      expect(() =>
        reopened.storedResultsForStream("scan-1", "oss", {
          inputFp: "cfg-1",
        }),
      ).toThrow(pattern);
    },
  );

  it.each<{
    name: string;
    sql: string;
    read: (store: HistoryStore) => unknown;
    pattern: RegExp;
  }>([
    {
      name: "findings.kind",
      sql: `UPDATE findings SET kind = 'mystery' WHERE scan_id = 'scan-1'`,
      read: (store) => store.findings("scan-1"),
      pattern: /kind holds unexpected/,
    },
    // files.verdict carries a CHECK constraint — corruption is refused at
    // write time there; kind/summary/streams have no such guard.
    {
      name: "scans.summary_json",
      sql: `UPDATE scans SET summary_json = '{corrupt' WHERE id = 'scan-1'`,
      read: (store) => store.getScan("scan-1"),
      pattern: /summary_json holds invalid JSON/,
    },
    {
      name: "scans.streams_json",
      sql: `UPDATE scans SET streams_json = '[1]' WHERE id = 'scan-1'`,
      read: (store) => store.getScan("scan-1"),
      pattern: /not a string array/,
    },
  ])(
    "a corrupt $name row fails the read with a safe error",
    ({ sql, read, pattern }) => {
      const dbPath = dbPathIn(tempDir());
      const store = openStore(dbPath);
      const runId = store.openScan(scanInput());
      store.recordGroup("scan-1", completedGroup({ findings: [finding()] }), {
        runId,
      });
      store.close();
      stores.splice(stores.indexOf(store), 1);

      // A malformed enum/JSON blob must surface as a decoding error —
      // never silently decode into a "valid" result.
      const raw = new DatabaseSync(dbPath);
      raw.prepare(sql).run();
      raw.close();

      const reopened = openStore(dbPath);
      expect(() => read(reopened)).toThrow(pattern);
    },
  );
});

describe("stream runs", () => {
  it("adds stream coverage only after a completed stream run", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));

    const runId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
    expect(store.getScan("scan-1")?.streams).toEqual(["oss"]);

    expect(
      store.finishScanRun(runId, { status: "completed", markStream: "agw" }),
    ).toBe(true);
    expect(store.getScan("scan-1")?.streams).toEqual(["oss", "agw"]);

    const stoppedRunId = store.openStreamRun("scan-1", "pi", "pi@1", "cfg-2");
    expect(
      store.finishScanRun(stoppedRunId, {
        status: "stopped-manual",
        markStream: "pi",
      }),
    ).toBe(true);
    expect(store.getScan("scan-1")?.streams).toEqual(["oss", "agw"]);
  });
});
