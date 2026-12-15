// Run contract tests: run_lock fencing (in-process and real two-process),
// scan_runs metadata, content-versioned findings and the backup snapshot.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  request,
  scanInput,
  tempDir,
} from "../history-contract.fixture.js";
import type { ScanRequestSnapshot } from "../index.js";

const withRawDb = <T>(dbPath: string, action: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(dbPath);
  try {
    return action(db);
  } finally {
    db.close();
  }
};

const storedRequestJson = (dbPath: string): string =>
  withRawDb(dbPath, (db) =>
    String(db.prepare("SELECT request_json FROM scans WHERE id = 'scan-1'").get()?.request_json),
  );

const persistedDbBytes = (dbPath: string): string =>
  [dbPath, `${dbPath}-wal`]
    .filter(existsSync)
    .map((path) => readFileSync(path).toString("utf8"))
    .join("");

const setScanSummary = (dbPath: string, summary: unknown): void => {
  withRawDb(dbPath, (db) => {
    db.prepare("UPDATE scans SET summary_json = ? WHERE id = 'scan-1'").run(
      JSON.stringify(summary),
    );
  });
};

const runRequestFields = (): void => {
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

  const encoded = storedRequestJson(dbPath);
  expect(encoded).not.toContain("SENTINEL");
  expect(JSON.parse(encoded)).toEqual(safe);
  expect(store.getScan("scan-1")?.request).toEqual(safe);
  expect(persistedDbBytes(dbPath)).not.toContain("SENTINEL");
  const { request: snapshot, ...inputWithoutRequest } = scanInput();
  expect(snapshot).toBeDefined();
  expect(() => store.openScan(inputWithoutRequest, owner)).toThrow(/request/);
};

const requestFieldsTest = (): void => {
  it("stores only allowlisted request fields for a fenced scan", runRequestFields);
};

const runImmutableSnapshot = (): void => {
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
};

const immutableSnapshotTest = (): void => {
  it("keeps the request snapshot immutable across resume runs", runImmutableSnapshot);
};

const runUsageAccumulation = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const usage = (piCalls: number) => ({
    piCalls,
    piAttempts: piCalls,
    piTokens: { input: piCalls * 10, output: piCalls },
  });
  store.openScan(scanInput());
  store.finishScan("scan-1", "stopped-manual", { usage: usage(2), durationMs: 123 }, 2000);
  store.resumeScan("scan-1", { startedAt: 3000 });
  store.finishScan("scan-1", "completed", { usage: usage(3) }, 4000);
  const streamRun = store.openStreamRun("scan-1", "pi", "pi@test", "cfg-1");
  store.finishScanRun(streamRun, {
    status: "completed",
    detail: { usage: usage(7) },
    markStream: "pi",
  });
  // Only validated usage survives the resume — terminal fields of the
  // finished run (durationMs here) are cleared at reopen.
  expect(store.getScan("scan-1")?.summary).toEqual({ usage: usage(12) });
  expect(store.scanRuns("scan-1").at(-1)?.detail).toMatchObject({
    usage: usage(7),
  });
};

const usageAccumulationTest = (): void => {
  it("accumulates usage across resume and added stream runs", runUsageAccumulation);
};

const runClearedSummary = (): void => {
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
};

const clearedSummaryTest = (): void => {
  it("clears the terminal summary on resume but keeps validated usage", runClearedSummary);
};

const runNormalizedSummary = (): void => {
  const dbPath = dbPathIn(tempDir());
  const first = openStore(dbPath);
  first.openScan(scanInput());
  first.close();

  // A row reopened before the fix (or left mid-run) can carry a
  // terminal summary on a 'running' status — resume strips it down to
  // the validated usage either way.
  setScanSummary(dbPath, {
    usage: { piCalls: 4, piTokens: { input: 40, output: 4 } },
    counts: { findings: 9 },
  });

  const store = openStore(dbPath);
  store.resumeScan("scan-1", { startedAt: 3000 });
  expect(store.getScan("scan-1")?.summary).toEqual({
    usage: { piCalls: 4, piAttempts: 4, piTokens: { input: 40, output: 4 } },
  });
  expect(store.getScan("scan-1")?.status).toBe("running");
};

const normalizedSummaryTest = (): void => {
  it("normalizes the summary of a crash-residue running scan on resume", runNormalizedSummary);
};

const runCorruptUsage = (): void => {
  const dbPath = dbPathIn(tempDir());
  const first = openStore(dbPath);
  first.openScan(scanInput());
  first.finishScan("scan-1", "completed", { counts: { findings: 1 } }, 2000);
  first.close();

  setScanSummary(dbPath, {
    usage: { piCalls: -1, piTokens: { input: "x", output: 0 } },
    stale: true,
  });

  const store = openStore(dbPath);
  store.resumeScan("scan-1", { startedAt: 3000 });
  expect(store.getScan("scan-1")?.summary).toBeUndefined();
};

const corruptUsageTest = (): void => {
  it("drops a corrupt stored usage instead of resurrecting it on resume", runCorruptUsage);
};

const shellUsage = (piCalls: number) => ({
  piCalls,
  piTokens: { input: piCalls * 10, output: piCalls },
});

const runConsolidatedVersions = (): void => {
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

  store.recordGroup("scan-1", completedGroup({ paths: ["a.ts"], sha256: "b".repeat(64) }));

  expect(store.consolidatedFindings("scan-1")).toEqual([
    expect.objectContaining({ id: "shared", paths: ["b.ts"] }),
  ]);
  expect(store.staleFindingsCount("scan-1")).toBe(1);
  expect(store.consolidatedFiles("scan-1")).toEqual([
    expect.objectContaining({ path: "a.ts", findingIds: [] }),
    expect.objectContaining({ path: "b.ts", findingIds: ["shared"] }),
  ]);
};

const consolidatedVersionsTest = (): void => {
  it("keeps unchanged duplicate paths live and splits stale attribution", runConsolidatedVersions);
};

const runRepeatedFinding = (): void => {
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
};

const repeatedFindingTest = (): void => {
  it("stores a repeated finding id under the new group sha", runRepeatedFinding);
};

const runRuleId = (): void => {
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
};

const ruleIdTest = (): void => {
  it("preserves one rule ID across replay and hides conflicting rule IDs", runRuleId);
};

const runBackup = async (): Promise<void> => {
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

  expect(snapshot.prepare("SELECT finding_id FROM findings ORDER BY finding_id").all()).toEqual([
    { finding_id: "0123456789abcdef" },
  ]);
  snapshot.close();
};

const backupTest = (): void => {
  it("copies a consistent snapshot out of the live WAL database", runBackup);
};

const runRepeatedFinishScan = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  store.finishScan("scan-1", "completed", { usage: shellUsage(3), counts: { findings: 1 } }, 2000);
  const scanBefore = store.getScan("scan-1");
  const runsBefore = store.scanRuns("scan-1");

  expect(() => store.finishScan("scan-1", "failed", { usage: shellUsage(9) }, 3000)).toThrow(
    /already finished/,
  );

  // Status, streams and usage stay exactly what the first finish left.
  expect(store.getScan("scan-1")).toEqual(scanBefore);
  expect(store.scanRuns("scan-1")).toEqual(runsBefore);
};

const repeatedFinishScanTest = (): void => {
  it("a repeated finishScan throws and mutates nothing", runRepeatedFinishScan);
};

const runRepeatedFinishScanRun = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["oss"] }));
  const runId = store.openStreamRun("scan-1", "agw", "agw@1", "cfg-1");
  store.finishScanRun(runId, {
    status: "completed",
    detail: { usage: shellUsage(4), marker: "first" },
    markStream: "agw",
  });
  const scanBefore = store.getScan("scan-1");
  const runBefore = store.scanRuns("scan-1").find((run) => run.id === runId);

  expect(() =>
    store.finishScanRun(runId, {
      status: "failed",
      detail: { usage: shellUsage(8), marker: "second" },
      markStream: "pi",
    }),
  ).toThrow(/already finished/);

  expect(store.getScan("scan-1")).toEqual(scanBefore);
  expect(store.scanRuns("scan-1").find((run) => run.id === runId)).toEqual(runBefore);
};

const repeatedFinishScanRunTest = (): void => {
  it("a repeated finishScanRun throws and mutates nothing", runRepeatedFinishScanRun);
};

const metadataTests = (): void => {
  requestFieldsTest();
  immutableSnapshotTest();
  usageAccumulationTest();
  clearedSummaryTest();
  normalizedSummaryTest();
  corruptUsageTest();
};

const contentTests = (): void => {
  consolidatedVersionsTest();
  repeatedFindingTest();
  ruleIdTest();
};

const terminalTests = (): void => {
  repeatedFinishScanTest();
  repeatedFinishScanRunTest();
};

describe("scan run metadata", () => {
  metadataTests();
});

describe("consolidated content versions", () => {
  contentTests();
});

describe("backupTo", () => {
  backupTest();
});

describe("terminal writes are one-shot", () => {
  terminalTests();
});
