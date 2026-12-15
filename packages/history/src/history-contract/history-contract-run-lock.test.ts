import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import type { FileVerdict, Finding, GroupCompleted } from "@codescan/core";
import { describe, expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  REPO_ROOT,
  scanInput,
  tempDir,
} from "../history-contract.fixture.js";
import { HistoryOwnershipError } from "../index.js";
import { testClock } from "../stream-state/test-clock.fixture.js";
import type { HistoryStore, RunFingerprint } from "./history-store.js";

const STALE = 45_000;

interface SeedJudgmentInput {
  readonly dbPath: string;
  readonly scanId: string;
  readonly rows: readonly {
    readonly findingId: string;
    readonly inputHash: string;
    readonly confidence: "low" | "medium" | "high";
  }[];
  readonly judgeFp: string;
}

const seedHistoricalJudgments = (input: SeedJudgmentInput): void => {
  const db = new DatabaseSync(input.dbPath);
  try {
    const insert = db.prepare(
      `INSERT INTO judgments
         (scan_id, finding_id, input_hash, judge_fp, confidence)
       VALUES (?, ?, ?, ?, ?)`,
    );
    input.rows.forEach((row) => {
      insert.run(input.scanId, row.findingId, row.inputHash, input.judgeFp, row.confidence);
    });
  } finally {
    db.close();
  }
};

const acquireConflictTest = (): void => {
  const clock = testClock(1000);
  const store = openStore(dbPathIn(tempDir()), clock.now);

  expect(store.acquireRun("s1", "owner-a", STALE)).toBe("owner-a");
  // The lock is global — a foreign owner is refused even on another scan.
  expect(store.acquireRun("s2", "owner-b", STALE)).toBeUndefined();
  // Same-owner re-acquire refreshes (idempotent retry).
  expect(store.acquireRun("s1", "owner-a", STALE)).toBe("owner-a");

  clock.advance(STALE + 1); // heartbeat goes stale → the lock may be stolen
  expect(store.acquireRun("s2", "owner-b", STALE)).toBe("owner-b");
  expect(store.pulseRun("owner-a").owned).toBe(false);
  store.releaseRun("owner-b");
  expect(store.acquireRun("s3", "owner-c", STALE)).toBe("owner-c");
};

const runAcquireConflict = (): void => {
  it("acquire → live conflict → steal after staleMs → old owner fenced", acquireConflictTest);
};

const pulseTest = (): void => {
  const clock = testClock(1000);
  const store = openStore(dbPathIn(tempDir()), clock.now);
  store.acquireRun("s1", "owner-a", STALE);

  clock.advance(STALE - 1);
  expect(store.pulseRun("owner-a")).toEqual({
    owned: true,
    stopRequested: false,
  });
  // The pulse moved the heartbeat — a thief at the old stale point fails.
  clock.advance(2);
  expect(store.acquireRun("s2", "owner-b", STALE)).toBeUndefined();

  expect(store.requestStop("s1")).toBe(true);
  expect(store.pulseRun("owner-a")).toEqual({
    owned: true,
    stopRequested: true,
  });
};

const runPulse = (): void => {
  it("pulseRun refreshes the heartbeat and surfaces stop_requested", pulseTest);
};

const requestStopTest = (): void => {
  const clock = testClock(1000);
  const store = openStore(dbPathIn(tempDir()), clock.now);
  store.acquireRun("s1", "owner-a", STALE);
  expect(store.requestStop("ghost")).toBe(false);
  clock.advance(STALE + 1);
  expect(store.requestStop("s1")).toBe(false);
};

const runRequestStop = (): void => {
  it("requestStop is false on a dead lock, a missing lock, another scan", requestStopTest);
};

const releaseTest = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.acquireRun("s1", "owner-a", STALE);
  store.releaseRun("owner-b"); // not ours — no-op
  expect(store.acquireRun("s1", "owner-b", STALE)).toBeUndefined();
  store.releaseRun("owner-a");
  expect(store.acquireRun("s1", "owner-b", STALE)).toBe("owner-b");
};

const runRelease = (): void => {
  it("releaseRun is token-fenced", releaseTest);
};

const lockStateTest = (): void => {
  const clock = testClock(1000);
  const store = openStore(dbPathIn(tempDir()), clock.now);
  expect(store.lockState("s1")).toBeUndefined();
  store.acquireRun("s1", "owner-a", STALE);
  expect(store.lockState("s1")).toEqual({
    live: true,
    stopRequested: false,
    heartbeatAt: 1000,
    pid: process.pid,
  });
  clock.advance(STALE + 1);
  expect(store.lockState("s1")?.live).toBe(false);
};

const runLockState = (): void => {
  it("lockState reports liveness without exposing the token", lockStateTest);
};

const omittedOwnerFenceTest = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  store.finishScan("scan-1", "completed", undefined, 1500);
  const streamRunId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
  store.acquireRun("scan-1", "owner-a", STALE);

  expect(() => store.openScan(scanInput({ id: "scan-2" }))).toThrow(HistoryOwnershipError);
  expect(() => store.resumeScan("scan-1")).toThrow(HistoryOwnershipError);
  expect(() => store.openStreamRun("scan-1", "pi", "pi@1", "cfg-1")).toThrow(HistoryOwnershipError);
  expect(() => store.recordGroup("scan-1", completedGroup())).toThrow(HistoryOwnershipError);
  expect(() =>
    store.recordReadVerdicts("scan-1", [
      { path: "x.ts", verdict: "skipped", reason: "symlink", findingIds: [] },
    ]),
  ).toThrow(HistoryOwnershipError);
  expect(() => store.mergeStreamSkipped("scan-1", "agw", ["x.ts"])).toThrow(HistoryOwnershipError);
  expect(store.finishScanRun(streamRunId, { status: "completed" })).toBe(false);
  expect(store.updateProgress("scan-1", 1, 3)).toBe(false);
  expect(store.finishScan("scan-1", "completed", undefined, 2000)).toBe(false);
  expect(store.getScan("scan-1")?.progressDone).toBe(0);
};

const runOmittedOwnerFence = (): void => {
  it("fences writes when a caller omits the owner during an active run", omittedOwnerFenceTest);
};

const fencedWriterNoLeakTest = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  store.acquireRun("scan-1", "owner-a", STALE);

  // Under a live foreign lock every write fences first — the caller
  // learns ownership loss, never whether the scan id exists.
  const batch: readonly FileVerdict[] = [
    { path: "x.ts", verdict: "skipped", reason: "symlink", findingIds: [] },
  ];
  ["scan-1", "ghost-scan"].forEach((scanId) => {
    expect(() => store.recordGroup(scanId, completedGroup())).toThrow(HistoryOwnershipError);
    expect(() => store.recordGroup(scanId, completedGroup(), { owner: "owner-b" })).toThrow(
      HistoryOwnershipError,
    );
    expect(() => store.recordReadVerdicts(scanId, batch)).toThrow(HistoryOwnershipError);
    expect(() => store.recordReadVerdicts(scanId, batch, { owner: "owner-b" })).toThrow(
      HistoryOwnershipError,
    );
    expect(() => store.mergeStreamSkipped(scanId, "agw", ["x.ts"])).toThrow(HistoryOwnershipError);
  });
};

const runFencedWriterNoLeak = (): void => {
  it("does not reveal scan existence to a fenced-out writer", fencedWriterNoLeakTest);
};

const mergeSkippedScanTest = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  // A ghost scan matched zero rows and succeeded silently.
  expect(() => store.mergeStreamSkipped("ghost", "agw", ["x.ts"])).toThrow(/unknown scan/);
  store.openScan(scanInput());
  expect(() => store.mergeStreamSkipped("scan-1", "agw", ["x.ts"])).not.toThrow();
};

const runMergeSkippedScan = (): void => {
  it("mergeStreamSkipped requires an existing scan", mergeSkippedScanTest);
};

const prepareJudgmentScan = (dbPath: string): readonly Finding[] => {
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
  return bases;
};

const seedJudgmentsForBases = (dbPath: string, bases: readonly Finding[]): void => {
  const store = openStore(dbPath);
  expect("recordJudgments" in store).toBe(false);
  seedHistoricalJudgments({
    dbPath,
    scanId: "scan-1",
    rows: bases.map((base, index) => ({
      findingId: base.id,
      inputHash: `finding-input-hash-${String(index)}`,
      confidence: "low",
    })),
    judgeFp: "jev@model+adapter-contract-1",
  });
};

const expectJudgmentsLoaded = (store: HistoryStore, bases: readonly Finding[]): void => {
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
  expect(store.consolidatedFindings("scan-1").map((base) => base.confidence)).toEqual(
    bases.map((base) => base.confidence),
  );
  expect([...store.judgments("scan-1").values()][0]?.inputHash).toBe("finding-input-hash-0");
};

const judgmentsTest = (): void => {
  const dbPath = dbPathIn(tempDir());
  const bases = prepareJudgmentScan(dbPath);
  seedJudgmentsForBases(dbPath, bases);
  const store = openStore(dbPath);
  expectJudgmentsLoaded(store, bases);
};

const runJudgments = (): void => {
  it("reads stored judgment hashes without changing base findings", judgmentsTest);
};

interface ExpectedKeys {
  readonly streamKey: string;
  readonly fp: RunFingerprint;
  readonly expected: readonly string[];
}

const expectCompletedKeys = (store: HistoryStore, input: ExpectedKeys): void => {
  expect(store.completedKeysForStream("scan-1", input.streamKey, input.fp)).toEqual(
    new Set(input.expected),
  );
};

interface GroupKeyScenario {
  readonly store: HistoryStore;
  readonly owner: string;
  readonly runId: number;
  readonly group: GroupCompleted;
}

const expectGroupKeyFences = (input: GroupKeyScenario): void => {
  expect(() => input.store.recordGroup("scan-1", input.group, { owner: input.owner })).toThrow(
    /runId/,
  );
  expect(() =>
    input.store.recordGroup("scan-1", input.group, {
      owner: input.owner,
      runId: input.runId + 1,
    }),
  ).toThrow(/runId/);
  expectCompletedKeys(input.store, {
    streamKey: "oss",
    fp: { inputFp: "cfg-1" },
    expected: [],
  });
};

const recordStreamGroup = (store: HistoryStore, owner: string): void => {
  const streamRunId = store.openStreamRun("scan-1", "oss:fio", "fio@2", "inputs-2", { owner });
  store.recordGroup("scan-1", completedGroup({ resumeKeys: ["h2|oss:fio"] }), {
    owner,
    runId: streamRunId,
  });
};

const groupKeysTest = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const owner = "owner-a";
  store.acquireRun("scan-1", owner, STALE);
  const runId = store.openScan(scanInput(), owner);
  const group = completedGroup({ resumeKeys: ["h|oss"] });

  expectGroupKeyFences({ store, owner, runId, group });
  store.recordGroup("scan-1", group, { owner, runId });
  expectCompletedKeys(store, {
    streamKey: "oss",
    fp: { inputFp: "cfg-1" },
    expected: ["h|oss"],
  });

  recordStreamGroup(store, owner);
  expectCompletedKeys(store, {
    streamKey: "oss:fio",
    fp: { inputFp: "inputs-2", detectorFp: "fio@2" },
    expected: ["h2|oss:fio"],
  });
  expectCompletedKeys(store, {
    streamKey: "oss:fio",
    fp: { inputFp: "inputs-2", detectorFp: "fio@3" },
    expected: [],
  });
};

const runGroupKeys = (): void => {
  it("records group keys only against the matching active scan run", groupKeysTest);
};

const otherScanOwnerTest = (): void => {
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
};

const runOtherScanOwner = (): void => {
  it("does not let one scan owner write another scan", otherScanOwnerTest);
};

const CROSS_PROCESS_SOURCE = String.raw`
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

const spawnHistoryChild = (dbPath: string, source: string) => {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--conditions=source", "--input-type=module", "-e", source],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, CODESCAN_HISTORY_DB: dbPath },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const lines = createInterface({ input: child.stdout });
  return { child, lines };
};

type ChildHandle = ReturnType<typeof spawnHistoryChild>;

const crossProcessStep = async (
  store: ReturnType<typeof openStore>,
  handle: ChildHandle,
  clock: ReturnType<typeof testClock>,
): Promise<void> => {
  expect(String((await once(handle.lines, "line"))[0])).toBe("ready");
  expect(store.acquireRun("scan-cross", "owner-parent", 10_000)).toBeUndefined();
  clock.advance(20_000);
  expect(store.acquireRun("scan-cross", "owner-parent", 10_000)).toBe("owner-parent");
  handle.child.stdin.write("attempt\n");
  expect(JSON.parse(String((await once(handle.lines, "line"))[0]))).toEqual({
    write: "HistoryOwnershipError",
    progress: false,
  });
  expect(store.getScan("scan-cross")?.progressDone).toBe(0);
};

const runCrossProcessFence = async (): Promise<void> => {
  const dbPath = dbPathIn(tempDir());
  const clock = testClock(1000);
  const store = openStore(dbPath, clock.now);
  const handle = spawnHistoryChild(dbPath, CROSS_PROCESS_SOURCE);
  try {
    await crossProcessStep(store, handle, clock);
  } finally {
    handle.child.kill();
    handle.lines.close();
    store.releaseRun("owner-parent");
  }
};

const crossProcessFenceTest = (): void => {
  it(
    "fences a writer from a second process after the lock is stolen",
    runCrossProcessFence,
    10_000,
  );
};

const ownershipTests = (): void => {
  runAcquireConflict();
  runPulse();
  runRequestStop();
  runRelease();
  runLockState();
  runOmittedOwnerFence();
  runFencedWriterNoLeak();
  runMergeSkippedScan();
};

const metadataTests = (): void => {
  runJudgments();
  runGroupKeys();
  runOtherScanOwner();
  crossProcessFenceTest();
};

describe("run_lock ownership", () => {
  ownershipTests();
  metadataTests();
});
