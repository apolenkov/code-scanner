import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import type { FileVerdict } from "@codescan/core";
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

registerCleanup();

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
