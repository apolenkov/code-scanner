import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import { activeEnv, fingerprint } from "../test-utils/async-fixture/central-history.fixture.js";
import { storedResultsForScan } from "../ui/resume/resume.js";
import {
  historyStoreWithStoredResults,
  legacyV1ScanRecord,
  piHistorySummary,
  writeCompletedSummaryScan,
} from "./history-test/scan-history.fixture.js";
import {
  beginCrashedScan,
  beginInitialResumeRun,
  expectRecoveredCrashHistory,
  resumeCompletedRun,
  resumeCrashedScan,
} from "./history-test/scan-recovery.fixture.js";
import {
  addCompletedAgwStream,
  completeStreamKeyRun,
  expectCompletedStreamHistory,
  expectStoppedOssStream,
  expectStoredStreamKey,
  recordInitialStreamScan,
  startStoppedOssStream,
  startStreamKeyScan,
  stopPiStreamRun,
  streamKeyCases,
  streamRunSummary,
} from "./history-test/stream-run-history.fixture.js";

describe("scan history persistence", () => {
  it("persists actual Pi evidence and measured timings in scan history", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-summary-"));
    const path = join(root, "history.db");
    const summary = piHistorySummary();
    try {
      writeCompletedSummaryScan(path, summary);
      const reader = openHistory(path);
      try {
        expect(reader.getScan("summary-scan")?.summary).toEqual(summary);
      } finally {
        reader.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses legacy request-v1 clean results before reading stored results", () => {
    const current = fingerprint(activeEnv);
    const legacyScan = legacyV1ScanRecord(current);
    const cleanResults = new Map([[`${"a".repeat(64)}|oss`, { findings: [] }]]);
    const readStoredResults = vi.fn(() => cleanResults);
    const store = historyStoreWithStoredResults(readStoredResults);
    expect(() => storedResultsForScan(legacyScan, current, store)).toThrow(
      expect.objectContaining({ details: { reason: "config-hash" } }),
    );
    expect(readStoredResults).not.toHaveBeenCalled();
  });
});

describe("scan resume", () => {
  it("resumes an existing scan with the same scan id and a new run id", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-resume-"));
    const path = join(root, "history.db");
    try {
      const first = beginInitialResumeRun(path);
      const resumed = resumeCompletedRun(path);
      expect(resumed.scanId).toBe(first.scanId);
      expect(resumed.runId).not.toBe(first.runId);
      const reader = openHistory(path);
      try {
        expect(reader.getScan("resume-scan")?.status).toBe("completed");
        expect(reader.scanRuns("resume-scan").map((run) => run.id)).toEqual([
          first.runId,
          expect.any(Number),
        ]);
      } finally {
        reader.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("scan crash recovery", () => {
  it("recovers a scan whose run died with its lease", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-crash-"));
    const path = join(root, "history.db");
    try {
      const first = beginCrashedScan(path);
      const resumed = resumeCrashedScan(path);
      expect(resumed.scanId).toBe(first.scanId);
      expect(resumed.runId).not.toBe(first.runId);
      expectRecoveredCrashHistory(path);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("stream run history", () => {
  it("finishes stream runs without changing scan status and marks only completed coverage", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-"));
    const path = join(root, "history.db");
    try {
      recordInitialStreamScan(path, streamRunSummary);
      const completedRunId = addCompletedAgwStream(path, streamRunSummary);
      stopPiStreamRun(path);
      expectCompletedStreamHistory(path, streamRunSummary, completedRunId);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("stream key history", () => {
  it("stores base detector ids in scan coverage and exact keys on stream runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-key-"));
    const path = join(root, "history.db");
    try {
      streamKeyCases.forEach((item, index) => {
        const scanId = `stream-key-${String(index)}`;
        startStreamKeyScan(path, scanId, item.streamKey === "oss:fio");
        const runId = completeStreamKeyRun(path, scanId, item);
        expectStoredStreamKey({ path, scanId, item, runId });
      });
      startStoppedOssStream(path);
      expectStoppedOssStream(path);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
