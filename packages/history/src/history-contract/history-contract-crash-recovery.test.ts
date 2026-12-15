import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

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
import type { HistoryStore } from "./history-store.js";

const STALE = 45_000;

const CRASH_CHILD_SOURCE = String.raw`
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

interface RecoveredRuns {
  readonly resumedRunId: number;
  readonly deadRunId: number;
}

const inspectRunRecovery = (store: HistoryStore, finishedAt: number): RecoveredRuns => {
  const resumedRunId = store.resumeScan("scan-crash", {
    owner: "owner-parent",
  });
  const runs = store.scanRuns("scan-crash");
  expect(runs).toHaveLength(2);
  const deadRun = runs[0];
  if (deadRun === undefined) throw new Error("expected the dead run");
  expect(deadRun).toMatchObject({
    status: "failed",
    finishedAt,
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
  return { resumedRunId, deadRunId: deadRun.id };
};

const finishRecoveredRun = (store: HistoryStore, runs: RecoveredRuns): void => {
  // The stale owner is fenced out by the token change.
  expect(() =>
    store.recordGroup("scan-crash", completedGroup(), {
      owner: "owner-child",
      runId: runs.deadRunId,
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
    { owner: "owner-parent", runId: runs.resumedRunId },
  );
  expect(
    store.finishScan("scan-crash", "completed", undefined, 61_000, {
      owner: "owner-parent",
    }),
  ).toBe(true);
  expect(store.consolidatedFindings("scan-crash").map((f) => f.id)).toEqual(["committed", "later"]);
  expect(store.consolidatedFiles("scan-crash").map((f) => f.path)).toEqual([
    "a.ts",
    "b.ts",
    "c.ts",
  ]);
  expect(store.getScan("scan-crash")?.status).toBe("completed");
};

const stopChild = async (handle: ChildHandle): Promise<void> => {
  expect(String((await once(handle.lines, "line"))[0])).toBe("ready");
  handle.child.kill("SIGKILL");
  await once(handle.child, "exit");
};

const runKilledProcess = async (): Promise<void> => {
  const dbPath = dbPathIn(tempDir());
  const clock = testClock(60_000);
  const store = openStore(dbPath, clock.now);
  const handle = spawnHistoryChild(dbPath, CRASH_CHILD_SOURCE);
  try {
    await stopChild(handle);
    // The dead owner's heartbeat is stale — the lease can be stolen.
    expect(store.acquireRun("scan-crash", "owner-parent", 10_000)).toBe("owner-parent");
    const runs = inspectRunRecovery(store, 60_000);
    finishRecoveredRun(store, runs);
  } finally {
    handle.child.kill();
    handle.lines.close();
    store.releaseRun("owner-parent");
  }
};

const killedProcessTest = (): void => {
  it("resumes a killed run in a real process, keeping committed groups", runKilledProcess, 10_000);
};

const runOrphanRecovery = (): void => {
  const clock = testClock(1000);
  const store = openStore(dbPathIn(tempDir()), clock.now);
  store.acquireRun("scan-1", "owner-dead", STALE);
  const deadRunId = store.openScan(scanInput(), "owner-dead");
  clock.advance(STALE + 1);

  // An unfenced caller and a wrong token are refused before any steal.
  expect(() => store.resumeScan("scan-1")).toThrow(HistoryOwnershipError);
  expect(() => store.resumeScan("scan-1", { owner: "owner-rival" })).toThrow(HistoryOwnershipError);
  // The contender that steals the lease is the one allowed to recover.
  expect(store.acquireRun("scan-1", "owner-rival", STALE)).toBe("owner-rival");
  expect(store.acquireRun("scan-1", "owner-a", STALE)).toBeUndefined();
  expect(() => store.resumeScan("scan-1", { owner: "owner-a" })).toThrow(HistoryOwnershipError);

  const runId = store.resumeScan("scan-1", { owner: "owner-rival" });
  expect(runId).not.toBe(deadRunId);
  expect(store.scanRuns("scan-1").map((run) => run.status)).toEqual(["failed", "running"]);
};

const orphanRecoveryTest = (): void => {
  it("lets only the lease holder recover an orphaned run", runOrphanRecovery);
};

const runLiveOwnerProtected = (): void => {
  const clock = testClock(1000);
  const store = openStore(dbPathIn(tempDir()), clock.now);
  store.acquireRun("scan-1", "owner-live", STALE);
  store.openScan(scanInput(), "owner-live");

  // A fresh heartbeat refuses every takeover — the live run is protected.
  expect(store.acquireRun("scan-1", "owner-rival", STALE)).toBeUndefined();
  expect(() => store.resumeScan("scan-1", { owner: "owner-rival" })).toThrow(HistoryOwnershipError);
  expect(store.scanRuns("scan-1")[0]?.status).toBe("running");
  expect(store.getScan("scan-1")?.status).toBe("running");
};

const liveOwnerProtectedTest = (): void => {
  it("keeps a live owner's running scan unrecoverable", runLiveOwnerProtected);
};

const runLeaseLessRecovery = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  // An unfenced writer died before taking a lease — an open run with no
  // lock row has no live owner by the single-writer invariant.
  const deadRunId = store.openScan(scanInput());

  const runId = store.resumeScan("scan-1");
  expect(store.scanRuns("scan-1")).toEqual([
    expect.objectContaining({ id: deadRunId, status: "failed" }),
    expect.objectContaining({ id: runId, status: "running" }),
  ]);
};

const leaseLessRecoveryTest = (): void => {
  it("recovers a running scan that holds no lease at all", runLeaseLessRecovery);
};

describe("crash recovery of an interrupted run", () => {
  killedProcessTest();
  orphanRecoveryTest();
  liveOwnerProtectedTest();
  leaseLessRecoveryTest();
});
