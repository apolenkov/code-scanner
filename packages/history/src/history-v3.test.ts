// v3 contract tests: fail-closed history reset policy, run_lock fencing
// (in-process and real two-process), scan_runs metadata, content-versioned
// findings and the backup snapshot.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import type {
  DetectorId,
  FileVerdict,
  Finding,
  GroupCompleted,
} from "@codescan/core";
import { afterEach, describe, expect, it } from "vitest";

import type { HistoryStore, ScanRequestSnapshot } from "./index.js";
import { HistoryOwnershipError, openHistory } from "./index.js";

const SRC_DIR = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(SRC_DIR, "..", "..", "..");

const dirs: string[] = [];
const stores: HistoryStore[] = [];

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-v3-"));
  dirs.push(dir);
  return dir;
};

const dbPathIn = (dir: string): string => join(dir, "history.db");

const openStore = (dbPath: string, now?: () => number): HistoryStore => {
  const store =
    now === undefined ? openHistory(dbPath) : openHistory(dbPath, { now });
  stores.push(store);
  return store;
};

const seedHistoricalJudgments = (
  dbPath: string,
  scanId: string,
  rows: readonly {
    readonly findingId: string;
    readonly inputHash: string;
    readonly confidence: "low" | "medium" | "high";
  }[],
  judgeFp: string,
): void => {
  const db = new DatabaseSync(dbPath);
  try {
    const insert = db.prepare(
      `INSERT INTO judgments
         (scan_id, finding_id, input_hash, judge_fp, confidence)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(scanId, row.findingId, row.inputHash, judgeFp, row.confidence);
    }
  } finally {
    db.close();
  }
};

afterEach(() => {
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

interface GroupSpec {
  readonly paths?: readonly string[];
  readonly sha256?: string;
  readonly skippedReason?: "size" | "binary";
  readonly findings?: readonly Finding[];
  readonly perStream?: readonly (readonly [
    DetectorId,
    "checked" | "skipped" | "error",
  ])[];
  readonly errorCode?: string;
  readonly resumeKeys?: readonly string[];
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
      perStream: new Map(spec.perStream ?? [["oss", "checked"]]),
    },
    resumeKeys: spec.resumeKeys ?? [`${sha256}|oss`],
  };
};

const request = (
  over: Partial<ScanRequestSnapshot> = {},
): ScanRequestSnapshot => ({
  v: 1,
  streams: ["oss", "pi"],
  judge: "off",
  maxFileBytes: 1_048_576,
  inputHashes: {
    internalDomains: "h-dom",
    roster: "h-roster",
    customSpecs: "h-spec",
  },
  detectors: [`oss@0.1.0+gl:${"a".repeat(64)}`, "pi@0.1.0"],
  ...over,
});

const scanInput = (
  over: Partial<Parameters<HistoryStore["openScan"]>[0]> = {},
) => ({
  id: "scan-1",
  targetDir: "/repo",
  streams: ["oss", "pi"] as DetectorId[],
  configHash: "cfg-1",
  reveal: false,
  total: 3,
  startedAt: 1000,
  request: request(),
  ...over,
});

const tableNames = (dbPath: string): readonly string[] => {
  const raw = new DatabaseSync(dbPath);
  const names = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((row) => String(row.name));
  raw.close();
  return names;
};

const indexNames = (dbPath: string): readonly string[] => {
  const raw = new DatabaseSync(dbPath);
  const names = raw
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all()
    .map((row) => String(row.name));
  raw.close();
  return names;
};

const userVersion = (dbPath: string): number => {
  const raw = new DatabaseSync(dbPath);
  const row = raw.prepare("PRAGMA user_version").get();
  raw.close();
  return Number(row?.user_version);
};

describe("schema v7 reset policy", () => {
  it("creates the v12 layout on a fresh database", () => {
    const dbPath = dbPathIn(tempDir());
    openStore(dbPath);
    expect(userVersion(dbPath)).toBe(12);
    expect(tableNames(dbPath)).toEqual([
      "files",
      "findings",
      "groups_done",
      "judgments",
      "laya_assessments",
      "queued_scans",
      "run_lock",
      "scan_manifest",
      "scan_runs",
      "scans",
    ]);
    expect(indexNames(dbPath)).toEqual([
      "idx_files_scan_verdict",
      "idx_findings_scan_group",
      "idx_findings_scan_kind",
      "idx_findings_scan_severity",
      "idx_groups_done_scan_run",
      "idx_laya_assessments_scan",
      "idx_scan_runs_scan",
    ]);
  });

  it.each([3, 4, 5] as const)(
    "rejects unsupported schema v%d without changing bytes",
    (version) => {
      const dbPath = dbPathIn(tempDir());
      const db = new DatabaseSync(dbPath);
      db.exec("CREATE TABLE legacy (id TEXT PRIMARY KEY)");
      db.exec(`PRAGMA user_version = ${version}`);
      db.close();
      const before = readFileSync(dbPath);
      expect(() => openHistory(dbPath)).toThrow(/unsupported.*no changes made/);
      expect(readFileSync(dbPath)).toEqual(before);
      expect(userVersion(dbPath)).toBe(version);
    },
  );
});

describe("scan run metadata", () => {
  it("stores only allowlisted request fields for a fenced scan", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const owner = "owner-a";
    store.acquireRun("scan-1", owner, 45_000);
    const safe = { ...request(), deadlineAt: "2026-09-24T07:00:00.000Z" };
    const withSentinel = {
      ...safe,
      apiToken: "SENTINEL_REQUEST_SECRET",
      inputHashes: {
        ...safe.inputHashes,
        extra: "SENTINEL_NESTED_SECRET",
      },
    } as ScanRequestSnapshot;
    store.openScan(scanInput({ request: withSentinel }), owner);

    const raw = new DatabaseSync(dbPath);
    const encoded = String(
      raw.prepare("SELECT request_json FROM scans WHERE id = 'scan-1'").get()
        ?.request_json,
    );
    raw.close();
    expect(encoded).not.toContain("SENTINEL");
    expect(JSON.parse(encoded)).toEqual(safe);
    expect(store.getScan("scan-1")?.request).toEqual(safe);
    const persistedBytes = [dbPath, `${dbPath}-wal`]
      .filter(existsSync)
      .map((path) => readFileSync(path).toString("utf8"))
      .join("");
    expect(persistedBytes).not.toContain("SENTINEL");
    const { request: snapshot, ...inputWithoutRequest } = scanInput();
    expect(snapshot).toBeDefined();
    expect(() => store.openScan(inputWithoutRequest, owner)).toThrow(/request/);
  });

  it("keeps the request snapshot immutable across resume runs", () => {
    const store = openStore(dbPathIn(tempDir()));
    const snapshot = request();
    const firstRunId = store.openScan(scanInput({ request: snapshot }));
    store.updateProgress("scan-1", 2, 3);
    store.finishScan("scan-1", "stopped-manual", { done: 2 }, 2000);
    const resumedRunId = store.resumeScan("scan-1", { startedAt: 3000 });

    expect(store.getScan("scan-1")?.request).toEqual(snapshot);
    expect(store.scanRuns("scan-1")).toEqual([
      expect.objectContaining({
        id: firstRunId,
        kind: "scan",
        inputFp: "cfg-1",
        status: "stopped-manual",
        doneAtStart: 0,
        doneAtEnd: 2,
      }),
      expect.objectContaining({
        id: resumedRunId,
        kind: "scan",
        inputFp: "cfg-1",
        status: "running",
        startedAt: 3000,
        doneAtStart: 2,
      }),
    ]);
  });

  it("accumulates usage across resume and added stream runs", () => {
    const store = openStore(dbPathIn(tempDir()));
    const usage = (piCalls: number) => ({
      piCalls,
      piAttempts: piCalls,
      piTokens: { input: piCalls * 10, output: piCalls },
    });
    store.openScan(scanInput());
    store.finishScan(
      "scan-1",
      "stopped-manual",
      { usage: usage(2), durationMs: 123 },
      2000,
    );
    store.resumeScan("scan-1", { startedAt: 3000 });
    store.finishScan("scan-1", "completed", { usage: usage(3) }, 4000);
    const streamRun = store.openStreamRun("scan-1", "pi", "pi@test", "cfg-1");
    store.finishScanRun(streamRun, {
      status: "completed",
      detail: { usage: usage(7) },
      markStream: "pi",
    });
    // Only validated usage survives the resume — terminal fields of the
    // finished run (durationMs here) are cleared at reopen (CS-AUD-40).
    expect(store.getScan("scan-1")?.summary).toEqual({ usage: usage(12) });
    expect(store.scanRuns("scan-1").at(-1)?.detail).toMatchObject({
      usage: usage(7),
    });
  });

  it("clears the terminal summary on resume but keeps validated usage", () => {
    const store = openStore(dbPathIn(tempDir()));
    const usage = { piCalls: 2, piTokens: { input: 20, output: 2 } };
    store.openScan(scanInput());
    store.finishScan(
      "scan-1",
      "stopped-manual",
      { usage, counts: { findings: 5 }, durationMs: 99 },
      2000,
    );

    store.resumeScan("scan-1", { startedAt: 3000 });

    const scan = store.getScan("scan-1");
    expect(scan?.status).toBe("running");
    expect(scan?.finishedAt).toBeUndefined();
    // Stale terminal counters must not resurface on the dashboard while
    // the resumed run is live; accumulated usage is carried over.
    // Decoded usage is normalized: a missing piAttempts equals piCalls.
    expect(scan?.summary).toEqual({ usage: { ...usage, piAttempts: 2 } });
  });

  it("normalizes the summary of a crash-residue running scan on resume", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.close();
    stores.splice(stores.indexOf(first), 1);

    // A row reopened before the fix (or left mid-run) can carry a
    // terminal summary on a 'running' status — resume strips it down to
    // the validated usage either way.
    const raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE scans SET summary_json = ? WHERE id = 'scan-1'").run(
      JSON.stringify({
        usage: { piCalls: 4, piTokens: { input: 40, output: 4 } },
        counts: { findings: 9 },
      }),
    );
    raw.close();

    const store = openStore(dbPath);
    store.resumeScan("scan-1", { startedAt: 3000 });
    expect(store.getScan("scan-1")?.summary).toEqual({
      usage: { piCalls: 4, piAttempts: 4, piTokens: { input: 40, output: 4 } },
    });
    expect(store.getScan("scan-1")?.status).toBe("running");
  });

  it("drops a corrupt stored usage instead of resurrecting it on resume", () => {
    const dbPath = dbPathIn(tempDir());
    const first = openStore(dbPath);
    first.openScan(scanInput());
    first.finishScan("scan-1", "completed", { counts: { findings: 1 } }, 2000);
    first.close();
    stores.splice(stores.indexOf(first), 1);

    const raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE scans SET summary_json = ? WHERE id = 'scan-1'").run(
      JSON.stringify({
        usage: { piCalls: -1, piTokens: { input: "x", output: 0 } },
        stale: true,
      }),
    );
    raw.close();

    const store = openStore(dbPath);
    store.resumeScan("scan-1", { startedAt: 3000 });
    expect(store.getScan("scan-1")?.summary).toBeUndefined();
  });
});

describe("run_lock ownership", () => {
  const STALE = 45_000;

  it("acquire → live conflict → steal after staleMs → old owner fenced", () => {
    const dbPath = dbPathIn(tempDir());
    const t = { now: 1000 };
    const store = openStore(dbPath, () => t.now);

    expect(store.acquireRun("s1", "owner-a", STALE)).toBe("owner-a");
    // The lock is global — a foreign owner is refused even on another scan.
    expect(store.acquireRun("s2", "owner-b", STALE)).toBeUndefined();
    // Same-owner re-acquire refreshes (idempotent retry).
    expect(store.acquireRun("s1", "owner-a", STALE)).toBe("owner-a");

    t.now += STALE + 1; // heartbeat goes stale → the lock may be stolen
    expect(store.acquireRun("s2", "owner-b", STALE)).toBe("owner-b");
    expect(store.pulseRun("owner-a").owned).toBe(false);
    store.releaseRun("owner-b");
    expect(store.acquireRun("s3", "owner-c", STALE)).toBe("owner-c");
  });

  it("pulseRun refreshes the heartbeat and surfaces stop_requested", () => {
    const t = { now: 1000 };
    const store = openStore(dbPathIn(tempDir()), () => t.now);
    store.acquireRun("s1", "owner-a", STALE);

    t.now += STALE - 1;
    expect(store.pulseRun("owner-a")).toEqual({
      owned: true,
      stopRequested: false,
    });
    // The pulse moved the heartbeat — a thief at the old stale point fails.
    t.now += 2;
    expect(store.acquireRun("s2", "owner-b", STALE)).toBeUndefined();

    expect(store.requestStop("s1")).toBe(true);
    expect(store.pulseRun("owner-a")).toEqual({
      owned: true,
      stopRequested: true,
    });
  });

  it("requestStop is false on a dead lock, a missing lock, another scan", () => {
    const t = { now: 1000 };
    const store = openStore(dbPathIn(tempDir()), () => t.now);
    store.acquireRun("s1", "owner-a", STALE);
    expect(store.requestStop("ghost")).toBe(false);
    t.now += STALE + 1;
    expect(store.requestStop("s1")).toBe(false);
  });

  it("releaseRun is token-fenced", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.acquireRun("s1", "owner-a", STALE);
    store.releaseRun("owner-b"); // not ours — no-op
    expect(store.acquireRun("s1", "owner-b", STALE)).toBeUndefined();
    store.releaseRun("owner-a");
    expect(store.acquireRun("s1", "owner-b", STALE)).toBe("owner-b");
  });

  it("lockState reports liveness without exposing the token", () => {
    const t = { now: 1000 };
    const store = openStore(dbPathIn(tempDir()), () => t.now);
    expect(store.lockState("s1")).toBeUndefined();
    store.acquireRun("s1", "owner-a", STALE);
    expect(store.lockState("s1")).toEqual({
      live: true,
      stopRequested: false,
      heartbeatAt: 1000,
      pid: process.pid,
    });
    t.now += STALE + 1;
    expect(store.lockState("s1")?.live).toBe(false);
  });

  it("fences writes when a caller omits the owner during an active run", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.finishScan("scan-1", "completed", undefined, 1500);
    const streamRunId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
    store.acquireRun("scan-1", "owner-a", STALE);

    expect(() => store.openScan(scanInput({ id: "scan-2" }))).toThrow(
      HistoryOwnershipError,
    );
    expect(() => store.resumeScan("scan-1")).toThrow(HistoryOwnershipError);
    expect(() => store.openStreamRun("scan-1", "pi", "pi@1", "cfg-1")).toThrow(
      HistoryOwnershipError,
    );
    expect(() => store.recordGroup("scan-1", completedGroup())).toThrow(
      HistoryOwnershipError,
    );
    expect(() =>
      store.recordReadVerdicts("scan-1", [
        { path: "x.ts", verdict: "skipped", reason: "symlink", findingIds: [] },
      ]),
    ).toThrow(HistoryOwnershipError);
    expect(() => store.mergeStreamSkipped("scan-1", "agw", ["x.ts"])).toThrow(
      HistoryOwnershipError,
    );
    expect(store.finishScanRun(streamRunId, { status: "completed" })).toBe(
      false,
    );
    expect(store.updateProgress("scan-1", 1, 3)).toBe(false);
    expect(store.finishScan("scan-1", "completed", undefined, 2000)).toBe(
      false,
    );
    expect(store.getScan("scan-1")?.progressDone).toBe(0);
  });

  it("does not reveal scan existence to a fenced-out writer", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.acquireRun("scan-1", "owner-a", STALE);

    // Under a live foreign lock every write fences first — the caller
    // learns ownership loss, never whether the scan id exists.
    const batch: readonly FileVerdict[] = [
      { path: "x.ts", verdict: "skipped", reason: "symlink", findingIds: [] },
    ];
    for (const scanId of ["scan-1", "ghost-scan"]) {
      expect(() => store.recordGroup(scanId, completedGroup())).toThrow(
        HistoryOwnershipError,
      );
      expect(() =>
        store.recordGroup(scanId, completedGroup(), { owner: "owner-b" }),
      ).toThrow(HistoryOwnershipError);
      expect(() => store.recordReadVerdicts(scanId, batch)).toThrow(
        HistoryOwnershipError,
      );
      expect(() =>
        store.recordReadVerdicts(scanId, batch, { owner: "owner-b" }),
      ).toThrow(HistoryOwnershipError);
      expect(() => store.mergeStreamSkipped(scanId, "agw", ["x.ts"])).toThrow(
        HistoryOwnershipError,
      );
    }
  });

  it("mergeStreamSkipped requires an existing scan", () => {
    const store = openStore(dbPathIn(tempDir()));
    // A ghost scan matched zero rows and succeeded silently.
    expect(() => store.mergeStreamSkipped("ghost", "agw", ["x.ts"])).toThrow(
      /unknown scan/,
    );
    store.openScan(scanInput());
    expect(() =>
      store.mergeStreamSkipped("scan-1", "agw", ["x.ts"]),
    ).not.toThrow();
  });

  it("reads stored judgment hashes without changing base findings", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const owner = "owner-a";
    store.acquireRun("scan-1", owner, STALE);
    const runId = store.openScan(scanInput(), owner);
    const rawFindings = [
      finding({ id: "finding-a", span: { startLine: 3, endLine: 3 } }),
      finding({ id: "finding-b", span: { startLine: 7, endLine: 7 } }),
    ];
    store.recordGroup("scan-1", completedGroup({ findings: rawFindings }), {
      owner,
      runId,
    });
    const bases = store.consolidatedFindings("scan-1");
    expect(bases).toHaveLength(2);

    expect("recordJudgments" in store).toBe(false);
    seedHistoricalJudgments(
      dbPath,
      "scan-1",
      bases.map((base, index) => ({
        findingId: base.id,
        inputHash: `finding-input-hash-${index}`,
        confidence: "low",
      })),
      "jev@model+adapter-contract-1",
    );

    expect([...store.judgments("scan-1").values()]).toEqual([
      {
        inputHash: "finding-input-hash-0",
        judgeFp: "jev@model+adapter-contract-1",
        confidence: "low",
      },
      {
        inputHash: "finding-input-hash-1",
        judgeFp: "jev@model+adapter-contract-1",
        confidence: "low",
      },
    ]);
    expect(
      store.consolidatedFindings("scan-1").map((base) => base.confidence),
    ).toEqual(bases.map((base) => base.confidence));
    expect([...store.judgments("scan-1").values()][0]?.inputHash).toBe(
      "finding-input-hash-0",
    );
  });

  it("records group keys only against the matching active scan run", () => {
    const store = openStore(dbPathIn(tempDir()));
    const owner = "owner-a";
    store.acquireRun("scan-1", owner, STALE);
    const runId = store.openScan(scanInput(), owner);
    const group = completedGroup({ resumeKeys: ["h|oss"] });

    expect(() => store.recordGroup("scan-1", group, { owner })).toThrow(
      /runId/,
    );
    expect(() =>
      store.recordGroup("scan-1", group, { owner, runId: runId + 1 }),
    ).toThrow(/runId/);
    expect(
      store.completedKeysForStream("scan-1", "oss", { inputFp: "cfg-1" }),
    ).toEqual(new Set());

    store.recordGroup("scan-1", group, { owner, runId });
    expect(
      store.completedKeysForStream("scan-1", "oss", { inputFp: "cfg-1" }),
    ).toEqual(new Set(["h|oss"]));

    const streamRunId = store.openStreamRun(
      "scan-1",
      "oss:fio",
      "fio@2",
      "inputs-2",
      { owner },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({ resumeKeys: ["h2|oss:fio"] }),
      { owner, runId: streamRunId },
    );
    expect(
      store.completedKeysForStream("scan-1", "oss:fio", {
        inputFp: "inputs-2",
        detectorFp: "fio@2",
      }),
    ).toEqual(new Set(["h2|oss:fio"]));
    expect(
      store.completedKeysForStream("scan-1", "oss:fio", {
        inputFp: "inputs-2",
        detectorFp: "fio@3",
      }),
    ).toEqual(new Set());
  });

  it("does not let one scan owner write another scan", () => {
    const store = openStore(dbPathIn(tempDir()));
    const otherRunId = store.openScan(scanInput({ id: "scan-2" }));
    store.acquireRun("scan-1", "owner-a", STALE);
    store.openScan(scanInput(), "owner-a");

    expect(() =>
      store.recordGroup("scan-2", completedGroup(), {
        owner: "owner-a",
        runId: otherRunId,
      }),
    ).toThrow(HistoryOwnershipError);
    expect(
      store.finishScan("scan-2", "completed", undefined, 2000, {
        owner: "owner-a",
      }),
    ).toBe(false);
    expect(store.getScan("scan-2")?.status).toBe("running");
    expect(store.getScan("scan-1")?.status).toBe("running");
  });

  it("fences a writer from a second process after the lock is stolen", async () => {
    const dbPath = dbPathIn(tempDir());
    const time = { now: 1000 };
    const store = openStore(dbPath, () => time.now);
    const source = String.raw`
      import { openHistory } from "./packages/history/src/index.ts";
      const store = openHistory(process.env.CODESCAN_HISTORY_DB, { now: () => 1000 });
      const owner = "owner-child";
      const token = store.acquireRun("scan-cross", owner, 10000);
      const runId = store.openScan({
        id: "scan-cross", targetDir: "/repo", streams: ["oss"],
        configHash: "cfg", total: 1, startedAt: 1000,
        request: {
          v: 1, streams: ["oss"], judge: "off", maxFileBytes: 1,
          inputHashes: { internalDomains: "h1", roster: "h2", customSpecs: "h3" },
          detectors: ["oss@0.1.0"],
        },
      }, token);
      process.stdout.write("ready\n");
      process.stdin.once("data", () => {
        let write = "accepted";
        try {
          const sha256 = "a".repeat(64);
          store.recordGroup("scan-cross", {
            sha256, paths: ["a.ts"], resumeKeys: [sha256 + "|oss"],
            scan: { group: {}, findings: [], perStream: new Map([["oss", "checked"]]) },
          }, { owner: token, runId });
        } catch (error) {
          write = error.name;
        }
        const progress = store.updateProgress("scan-cross", 1, 1, token);
        process.stdout.write(JSON.stringify({ write, progress }) + "\n");
        store.close();
      });
    `;
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--conditions=source",
        "--input-type=module",
        "-e",
        source,
      ],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, CODESCAN_HISTORY_DB: dbPath },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const lines = createInterface({ input: child.stdout });

    try {
      expect(String((await once(lines, "line"))[0])).toBe("ready");
      expect(
        store.acquireRun("scan-cross", "owner-parent", 10_000),
      ).toBeUndefined();
      time.now += 20_000;
      expect(store.acquireRun("scan-cross", "owner-parent", 10_000)).toBe(
        "owner-parent",
      );
      child.stdin.write("attempt\n");
      expect(JSON.parse(String((await once(lines, "line"))[0]))).toEqual({
        write: "HistoryOwnershipError",
        progress: false,
      });
      expect(store.getScan("scan-cross")?.progressDone).toBe(0);
    } finally {
      child.kill();
      lines.close();
      store.releaseRun("owner-parent");
    }
  }, 10_000);
});

describe("consolidated content versions", () => {
  it("keeps unchanged duplicate paths live and splits stale attribution", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const shaA = "a".repeat(64);
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["a.ts", "b.ts"],
        sha256: shaA,
        findings: [
          finding({ id: "shared", paths: ["a.ts", "b.ts"] }),
          finding({ id: "stale", paths: ["a.ts"] }),
        ],
      }),
    );

    store.recordGroup(
      "scan-1",
      completedGroup({ paths: ["a.ts"], sha256: "b".repeat(64) }),
    );

    expect(store.consolidatedFindings("scan-1")).toEqual([
      expect.objectContaining({ id: "shared", paths: ["b.ts"] }),
    ]);
    expect(store.staleFindingsCount("scan-1")).toBe(1);
    expect(store.consolidatedFiles("scan-1")).toEqual([
      expect.objectContaining({ path: "a.ts", findingIds: [] }),
      expect.objectContaining({ path: "b.ts", findingIds: ["shared"] }),
    ]);
  });

  it("stores a repeated finding id under the new group sha", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "a".repeat(64),
        findings: [finding({ id: "same", excerpt: "old" })],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "b".repeat(64),
        findings: [finding({ id: "same", excerpt: "new" })],
      }),
    );

    expect(store.findings("scan-1")).toHaveLength(2);
    expect(store.consolidatedFindings("scan-1")).toEqual([
      expect.objectContaining({ id: "same", excerpt: "new" }),
    ]);
    expect(store.staleFindingsCount("scan-1")).toBe(1);
  });

  it("preserves one rule ID across replay and hides conflicting rule IDs", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const first = finding({
      id: "rule-id",
      kind: "internal-domain",
      ruleId: "corp-internal-domain",
    });
    store.recordGroup("scan-1", completedGroup({ findings: [first] }));
    store.recordGroup("scan-1", completedGroup({ findings: [first] }));
    expect(store.findings("scan-1")[0]?.ruleId).toBe("corp-internal-domain");

    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [
          {
            ...first,
            ruleId: "corp-confidentiality-marker",
          },
        ],
      }),
    );
    expect(store.findings("scan-1")[0]?.ruleId).toBeUndefined();

    store.recordGroup("scan-1", completedGroup({ findings: [first] }));
    expect(store.findings("scan-1")[0]?.ruleId).toBeUndefined();
  });
});

describe("crash recovery of an interrupted run", () => {
  const STALE = 45_000;

  it("resumes a killed run in a real process, keeping committed groups", async () => {
    const dbPath = dbPathIn(tempDir());
    const time = { now: 60_000 };
    const store = openStore(dbPath, () => time.now);
    // The child pins its clock at 1000, so its heartbeat is stale under
    // the parent's clock — no sleeping to wait out the lease.
    const source = String.raw`
      import { openHistory } from "./packages/history/src/index.ts";
      const store = openHistory(process.env.CODESCAN_HISTORY_DB, { now: () => 1000 });
      const token = store.acquireRun("scan-crash", "owner-child", 10000);
      const runId = store.openScan({
        id: "scan-crash", targetDir: "/repo", streams: ["oss"],
        configHash: "cfg-crash", total: 3, startedAt: 1000,
        request: {
          v: 1, streams: ["oss"], judge: "off", maxFileBytes: 1,
          inputHashes: { internalDomains: "h1", roster: "h2", customSpecs: "h3" },
          detectors: ["oss@0.1.0"],
        },
      }, token);
      const group = (sha, paths, findings) => ({
        sha256: sha, paths, resumeKeys: [sha + "|oss"],
        scan: { group: {}, findings, perStream: new Map([["oss", "checked"]]) },
      });
      const hit = { id: "committed", paths: ["a.ts"], kind: "credential-secret",
        detectors: ["oss"], severity: "high", excerpt: "AK…LE [20]",
        confidence: "high", detectorVersion: "oss@0.1.0" };
      store.recordGroup("scan-crash", group("a".repeat(64), ["a.ts"], [hit]),
        { owner: token, runId });
      store.recordGroup("scan-crash", group("b".repeat(64), ["b.ts"], []),
        { owner: token, runId });
      store.updateProgress("scan-crash", 2, 3, token);
      process.stdout.write("ready\n");
      process.stdin.resume();
    `;
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--conditions=source",
        "--input-type=module",
        "-e",
        source,
      ],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, CODESCAN_HISTORY_DB: dbPath },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const lines = createInterface({ input: child.stdout });

    try {
      expect(String((await once(lines, "line"))[0])).toBe("ready");
      child.kill("SIGKILL");
      await once(child, "exit");

      // The dead owner's heartbeat is stale — the lease can be stolen.
      expect(store.acquireRun("scan-crash", "owner-parent", 10_000)).toBe(
        "owner-parent",
      );
      const resumedRunId = store.resumeScan("scan-crash", {
        owner: "owner-parent",
      });

      const runs = store.scanRuns("scan-crash");
      expect(runs).toHaveLength(2);
      const deadRun = runs[0];
      if (deadRun === undefined) throw new Error("expected the dead run");
      expect(deadRun).toMatchObject({
        status: "failed",
        finishedAt: time.now,
        doneAtStart: 0,
      });
      expect(deadRun.detail).toEqual({ interrupted: "owner-lease-stale" });
      expect(runs[1]).toMatchObject({
        id: resumedRunId,
        kind: "scan",
        status: "running",
        doneAtStart: 2,
        inputFp: "cfg-crash",
      });
      // Committed groups keep their keys — continuation must not re-call them.
      expect(
        store.completedKeysForStream("scan-crash", "oss", {
          inputFp: "cfg-crash",
        }),
      ).toEqual(new Set([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]));
      // The stale owner is fenced out by the token change.
      expect(() =>
        store.recordGroup("scan-crash", completedGroup(), {
          owner: "owner-child",
          runId: deadRun.id,
        }),
      ).toThrow(HistoryOwnershipError);

      // Only the unfinished group reruns under the new owner.
      store.recordGroup(
        "scan-crash",
        completedGroup({
          paths: ["c.ts"],
          sha256: "c".repeat(64),
          findings: [finding({ id: "later", paths: ["c.ts"] })],
        }),
        { owner: "owner-parent", runId: resumedRunId },
      );
      expect(
        store.finishScan("scan-crash", "completed", undefined, 61_000, {
          owner: "owner-parent",
        }),
      ).toBe(true);
      expect(store.consolidatedFindings("scan-crash").map((f) => f.id)).toEqual(
        ["committed", "later"],
      );
      expect(store.consolidatedFiles("scan-crash").map((f) => f.path)).toEqual([
        "a.ts",
        "b.ts",
        "c.ts",
      ]);
      expect(store.getScan("scan-crash")?.status).toBe("completed");
    } finally {
      child.kill();
      lines.close();
      store.releaseRun("owner-parent");
    }
  }, 10_000);

  it("lets only the lease holder recover an orphaned run", () => {
    const t = { now: 1000 };
    const store = openStore(dbPathIn(tempDir()), () => t.now);
    store.acquireRun("scan-1", "owner-dead", STALE);
    const deadRunId = store.openScan(scanInput(), "owner-dead");
    t.now += STALE + 1;

    // An unfenced caller and a wrong token are refused before any steal.
    expect(() => store.resumeScan("scan-1")).toThrow(HistoryOwnershipError);
    expect(() => store.resumeScan("scan-1", { owner: "owner-rival" })).toThrow(
      HistoryOwnershipError,
    );
    // The contender that steals the lease is the one allowed to recover.
    expect(store.acquireRun("scan-1", "owner-rival", STALE)).toBe(
      "owner-rival",
    );
    expect(store.acquireRun("scan-1", "owner-a", STALE)).toBeUndefined();
    expect(() => store.resumeScan("scan-1", { owner: "owner-a" })).toThrow(
      HistoryOwnershipError,
    );

    const runId = store.resumeScan("scan-1", { owner: "owner-rival" });
    expect(runId).not.toBe(deadRunId);
    expect(store.scanRuns("scan-1").map((run) => run.status)).toEqual([
      "failed",
      "running",
    ]);
  });

  it("keeps a live owner's running scan unrecoverable", () => {
    const t = { now: 1000 };
    const store = openStore(dbPathIn(tempDir()), () => t.now);
    store.acquireRun("scan-1", "owner-live", STALE);
    store.openScan(scanInput(), "owner-live");

    // A fresh heartbeat refuses every takeover — the live run is protected.
    expect(store.acquireRun("scan-1", "owner-rival", STALE)).toBeUndefined();
    expect(() => store.resumeScan("scan-1", { owner: "owner-rival" })).toThrow(
      HistoryOwnershipError,
    );
    expect(store.scanRuns("scan-1")[0]?.status).toBe("running");
    expect(store.getScan("scan-1")?.status).toBe("running");
  });

  it("recovers a running scan that holds no lease at all", () => {
    const store = openStore(dbPathIn(tempDir()));
    // An unfenced writer died before taking a lease — an open run with no
    // lock row has no live owner by the single-writer invariant.
    const deadRunId = store.openScan(scanInput());

    const runId = store.resumeScan("scan-1");
    expect(store.scanRuns("scan-1")).toEqual([
      expect.objectContaining({ id: deadRunId, status: "failed" }),
      expect.objectContaining({ id: runId, status: "running" }),
    ]);
  });
});

describe("backupTo", () => {
  it("copies a consistent snapshot out of the live WAL database", async () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    const snapshotPath = join(tempDir(), "snapshot.db");

    await store.backupTo(snapshotPath);
    const snapshot = new DatabaseSync(snapshotPath);
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["later.ts"],
        sha256: "b".repeat(64),
        findings: [finding({ id: "later", paths: ["later.ts"] })],
      }),
    );

    expect(
      snapshot
        .prepare("SELECT finding_id FROM findings ORDER BY finding_id")
        .all(),
    ).toEqual([{ finding_id: "0123456789abcdef" }]);
    snapshot.close();
  });
});

describe("terminal writes are one-shot (CS-AUD-45)", () => {
  const usage = (piCalls: number) => ({
    piCalls,
    piTokens: { input: piCalls * 10, output: piCalls },
  });

  it("a repeated finishScan throws and mutates nothing", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.finishScan(
      "scan-1",
      "completed",
      { usage: usage(3), counts: { findings: 1 } },
      2000,
    );
    const scanBefore = store.getScan("scan-1");
    const runsBefore = store.scanRuns("scan-1");

    expect(() =>
      store.finishScan("scan-1", "failed", { usage: usage(9) }, 3000),
    ).toThrow(/already finished/);

    // Status, streams and usage stay exactly what the first finish left.
    expect(store.getScan("scan-1")).toEqual(scanBefore);
    expect(store.scanRuns("scan-1")).toEqual(runsBefore);
  });

  it("a repeated finishScanRun throws and mutates nothing", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));
    const runId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
    store.finishScanRun(runId, {
      status: "completed",
      detail: { usage: usage(4), marker: "first" },
      markStream: "agw",
    });
    const scanBefore = store.getScan("scan-1");
    const runBefore = store.scanRuns("scan-1").find((run) => run.id === runId);

    expect(() =>
      store.finishScanRun(runId, {
        status: "failed",
        detail: { usage: usage(8), marker: "second" },
        markStream: "pi",
      }),
    ).toThrow(/already finished/);

    expect(store.getScan("scan-1")).toEqual(scanBefore);
    expect(store.scanRuns("scan-1").find((run) => run.id === runId)).toEqual(
      runBefore,
    );
  });
});
