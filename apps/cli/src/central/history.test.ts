import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore, ScanRecord } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import {
  activeEnv,
  completedGroup,
  fingerprint,
  request,
} from "../test-utils/central-history.fixture.js";
import { storedResultsForScan } from "../ui/resume.js";
import { beginCentralRun, type RunHistorySummary } from "./run.js";

describe("central and report histories", () => {
  it("persists actual Pi evidence and measured timings in scan history", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-summary-"));
    const path = join(root, "history.db");
    const summary: RunHistorySummary = {
      durationMs: 12,
      usage: {
        piCalls: 1,
        piAttempts: 1,
        piTokens: { input: 7, output: 3 },
      },
      counts: {
        files: 1,
        findings: 0,
        flagged: 0,
        clean: 1,
        skipped: 0,
        errors: 0,
      },
      pi: {
        piCoverage: {
          mode: "triage",
          threshold: 0.42,
          eligible: 1,
          selected: 1,
          checked: 1,
          notSelected: 0,
          errors: 0,
          technicalSkipped: 0,
          calls: 1,
        },
        piProvenance: {
          providerId: "gateway",
          modelId: "pi-model",
          modelRevision: "unknown",
          routeFingerprint: "route-9f4e",
          detectorVersion: "pi@1",
          contractVersion: "pi-review-v1",
        },
      },
      timings: { totalWallMs: 12, piCallMs: 3 },
    };
    const run = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "summary-scan",
    );
    try {
      run.openScan({
        targetDir: "/repo",
        streams: ["pi"],
        configHash: "summary-fingerprint",
        reveal: false,
        total: 1,
        startedAt: 100,
        request: { ...request, streams: ["pi"] },
      });
      run.finish("completed", summary);
    } finally {
      run.close();
    }

    const reader = openHistory(path);
    try {
      expect(reader.getScan("summary-scan")?.summary).toEqual(summary);
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses legacy request-v1 clean results before reading stored results", () => {
    const oldV1Fingerprint =
      "3b43e7f977287bfee67e4b6fb077ce1221bc4188abc9939fe79de0b723bd7468";
    const current = fingerprint(activeEnv);
    const legacyScan: ScanRecord = {
      id: "legacy-v1-scan",
      targetDir: "/repo",
      headSha: "head",
      startedAt: 1,
      finishedAt: 2,
      status: "stopped-manual",
      streams: current.request.streams,
      configHash: oldV1Fingerprint,
      reveal: false,
      progressDone: 1,
      progressTotal: 1,
      summary: null,
      request: current.request,
      progress: undefined,
      streamState: undefined,
    };
    const cleanResults = new Map([[`${"a".repeat(64)}|oss`, { findings: [] }]]);
    const readStoredResults = vi.fn(() => cleanResults);
    const store = {
      storedResultsForStream: readStoredResults,
    } as unknown as HistoryStore;

    expect(() => storedResultsForScan(legacyScan, current, store)).toThrow(
      expect.objectContaining({ details: { reason: "config-hash" } }),
    );
    expect(readStoredResults).not.toHaveBeenCalled();
  });

  it("resumes an existing scan with the same scan id and a new run id", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-resume-"));
    const path = join(root, "history.db");
    const first = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "resume-scan",
    );
    let firstRunId: number;
    try {
      firstRunId = first.openScan({
        targetDir: "/repo",
        streams: ["oss"],
        configHash: "resume-fingerprint",
        reveal: false,
        total: 1,
        startedAt: 100,
        request,
      });
      first.finish("completed", undefined);
    } finally {
      first.close();
    }

    const resumed = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "resume-scan",
    );
    try {
      const resumedRunId = resumed.resumeScan({ startedAt: 200 });
      expect(resumed.scanId).toBe(first.scanId);
      expect(resumedRunId).not.toBe(firstRunId);
      resumed.finish("completed", undefined);
    } finally {
      resumed.close();
    }

    const reader = openHistory(path);
    try {
      expect(reader.getScan("resume-scan")?.status).toBe("completed");
      expect(reader.scanRuns("resume-scan").map((run) => run.id)).toEqual([
        firstRunId,
        expect.any(Number),
      ]);
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("recovers a scan whose run died with its lease", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-crash-"));
    const path = join(root, "history.db");
    // The dead writer's clock is pinned in the past, so its heartbeat is
    // already stale for the next owner — no waiting on the lease timeout.
    const deadStore = openHistory(path, { now: () => 1000 });
    const first = beginCentralRun(
      deadStore,
      new AbortController(),
      "crash-scan",
    );
    const firstRunId = first.openScan({
      targetDir: "/repo",
      streams: ["oss"],
      configHash: "crash-fingerprint",
      reveal: false,
      total: 2,
      startedAt: 100,
      request,
    });
    first.onGroupCompleted(completedGroup("committed excerpt"));
    // SIGKILL: the handle dies mid-run without finish or lease release.
    deadStore.close();

    const resumed = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "crash-scan",
    );
    try {
      const resumedRunId = resumed.resumeScan({ startedAt: 200 });
      expect(resumed.scanId).toBe(first.scanId);
      expect(resumedRunId).not.toBe(firstRunId);
      const sha256 = "b".repeat(64);
      resumed.onGroupCompleted({
        sha256,
        paths: ["src/b.ts"],
        scan: {
          group: {
            canonical: {
              path: "src/b.ts",
              absPath: "/repo/src/b.ts",
              mode: 0o10_0644,
              sha256,
              sizeBytes: 1,
            },
            members: [
              {
                path: "src/b.ts",
                absPath: "/repo/src/b.ts",
                mode: 0o10_0644,
                sha256,
                sizeBytes: 1,
              },
            ],
            paths: ["src/b.ts"],
          },
          findings: [],
          errorCode: undefined,
          diagnostics: [],
          usageByDetector: new Map(),
          piCalled: false,
          perStream: new Map([["oss", "checked"]]),
        },
        resumeKeys: [`${sha256}|oss`],
      });
      resumed.finish("completed", undefined);
    } finally {
      resumed.close();
    }

    const reader = openHistory(path);
    try {
      const runs = reader.scanRuns("crash-scan");
      expect(runs.map((run) => run.status)).toEqual(["failed", "completed"]);
      expect(runs[0]?.detail).toEqual({ interrupted: "owner-lease-stale" });
      // The committed group's key survived the crash — the orchestrator
      // skips it; only the unfinished group was re-emitted.
      expect(reader.completedKeys("crash-scan")).toEqual(
        new Set([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]),
      );
      expect(reader.findings("crash-scan")).toHaveLength(1);
      expect(reader.files("crash-scan")).toHaveLength(2);
      expect(reader.getScan("crash-scan")?.status).toBe("completed");
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("finishes stream runs without changing scan status and marks only completed coverage", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-"));
    const path = join(root, "history.db");
    const summary = (piCalls: number) => ({
      durationMs: 1,
      usage: {
        piCalls,
        piAttempts: piCalls,
        piTokens: { input: piCalls * 10, output: piCalls },
      },
      counts: {
        files: 1,
        findings: 1,
        flagged: 1,
        clean: 0,
        skipped: 0,
        errors: 0,
      },
    });
    const initial = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "stream-scan",
    );
    try {
      initial.openScan({
        targetDir: "/repo",
        streams: ["oss"],
        configHash: "stream-fingerprint",
        reveal: false,
        total: 0,
        startedAt: 100,
        request,
      });
      initial.onGroupCompleted(completedGroup("masked test value"));
      initial.finish("completed", summary(0));
    } finally {
      initial.close();
    }

    const added = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "stream-scan",
    );
    let completedRunId: number;
    try {
      completedRunId = added.openStreamRun({
        streamKey: "agw",
        detectorFp: "agw@1.0.0",
        inputFp: "agw-input-fingerprint",
        startedAt: 200,
      });
      added.mergeStreamSkipped("agw", ["src/a.ts"]);
      added.finish("completed", summary(7));
    } finally {
      added.close();
    }

    const stopped = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "stream-scan",
    );
    try {
      stopped.openStreamRun({
        streamKey: "pi",
        detectorFp: "pi@1.0.0",
        inputFp: "pi-input-fingerprint",
        startedAt: 300,
      });
      stopped.finish("stopped-manual", undefined);
    } finally {
      stopped.close();
    }

    const reader = openHistory(path);
    try {
      expect(reader.getScan("stream-scan")).toMatchObject({
        status: "completed",
        streams: ["oss", "agw"],
        summary: { usage: summary(7).usage },
      });
      expect(reader.files("stream-scan")[0]?.streams.get("agw")).toBe(
        "skipped",
      );
      expect(reader.scanRuns("stream-scan")).toMatchObject([
        { kind: "scan", status: "completed" },
        {
          id: completedRunId,
          kind: "stream",
          status: "completed",
          detail: { usage: summary(7).usage },
        },
        { kind: "stream", status: "stopped-manual" },
      ]);
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stores base detector ids in scan coverage and exact keys on stream runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-key-"));
    const path = join(root, "history.db");
    const cases = [
      { streamKey: "oss:fio", coverage: "oss" },
      { streamKey: "oss:gitleaks", coverage: "oss" },
      { streamKey: "oss:future", coverage: "oss:future" },
      { streamKey: "agw", coverage: "agw" },
      { streamKey: "custom-http", coverage: "custom-http" },
    ] as const;
    const startScan = (scanId: string, withExistingFile = false): void => {
      const run = beginCentralRun(
        openHistory(path),
        new AbortController(),
        scanId,
      );
      try {
        run.openScan({
          targetDir: "/repo",
          streams: [],
          configHash: "stream-key-fingerprint",
          reveal: false,
          total: 0,
          startedAt: 100,
          request: { ...request, streams: [] },
        });
        if (withExistingFile) {
          run.onGroupCompleted(completedGroup("masked existing finding"));
        }
        run.finish("completed", undefined);
      } finally {
        run.close();
      }
    };

    try {
      for (const [index, item] of cases.entries()) {
        const scanId = `stream-key-${index}`;
        startScan(scanId, item.streamKey === "oss:fio");
        const streamRun = beginCentralRun(
          openHistory(path),
          new AbortController(),
          scanId,
        );
        let runId: number;
        try {
          runId = streamRun.openStreamRun({
            streamKey: item.streamKey,
            detectorFp: `${item.streamKey}@1.0.0`,
            inputFp: `${item.streamKey}-input`,
            startedAt: 200,
          });
          if (item.streamKey === "oss:fio") {
            streamRun.mergeStreamSkipped("oss", ["src/a.ts"]);
          }
          streamRun.finish("completed", undefined);
        } finally {
          streamRun.close();
        }

        const reader = openHistory(path);
        try {
          expect(reader.getScan(scanId)?.streams).toEqual([item.coverage]);
          expect(reader.scanRuns(scanId)[1]).toMatchObject({
            id: runId,
            kind: "stream",
            streamKey: item.streamKey,
            status: "completed",
          });
          if (item.streamKey === "oss:fio") {
            expect(reader.files(scanId)[0]?.streams.get("oss")).toBe("skipped");
          }
        } finally {
          reader.close();
        }
      }

      startScan("stopped-oss-stream");
      const stopped = beginCentralRun(
        openHistory(path),
        new AbortController(),
        "stopped-oss-stream",
      );
      try {
        stopped.openStreamRun({
          streamKey: "oss:gitleaks",
          detectorFp: "gitleaks@1.0.0",
          inputFp: "gitleaks-input",
          startedAt: 300,
        });
        stopped.finish("stopped-manual", undefined);
      } finally {
        stopped.close();
      }
      const reader = openHistory(path);
      try {
        expect(reader.getScan("stopped-oss-stream")?.streams).toEqual([]);
        expect(reader.scanRuns("stopped-oss-stream")[1]).toMatchObject({
          kind: "stream",
          streamKey: "oss:gitleaks",
          status: "stopped-manual",
        });
      } finally {
        reader.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
