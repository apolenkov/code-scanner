import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

import { describe, expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  registerCleanup,
  REPO_ROOT,
  scanInput,
  tempDir,
} from "./history-contract.fixture.js";
import { HistoryOwnershipError } from "./index.js";

registerCleanup();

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
