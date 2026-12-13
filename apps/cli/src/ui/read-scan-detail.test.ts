import type { DetectorId } from "@codescan/core";
import type { HistoryFileRow, ScanRequestSnapshot } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import {
  cleanupFixtures,
  detailOf,
  openScanWith,
  openStore,
  requestSnapshot,
} from "../test-utils/ui-read.fixture.js";
import { coverageFromFiles } from "./read.js";

afterEach(cleanupFixtures);

describe("buildScanDetail custom stream ids", () => {
  it("keeps a __proto__ custom stream in the coverage tally", () => {
    const row: HistoryFileRow = {
      path: "src/a.ts",
      sha256: "a".repeat(64),
      verdict: "clean",
      skipReason: undefined,
      errorCode: undefined,
      streams: new Map<DetectorId, "checked">([["__proto__", "checked"]]),
    };
    const coverage = coverageFromFiles([row]);
    expect(Object.keys(coverage)).toEqual(["__proto__"]);
    expect(
      Object.getOwnPropertyDescriptor(coverage, "__proto__")?.value,
    ).toEqual({ checked: 1, skipped: 0, errors: 0 });
  });

  it("keeps a custom-only request.streams selection", () => {
    const store = openStore();
    openScanWith(store, {
      request: requestSnapshot({
        streams: ["corpcheck"],
        detectors: ["corpcheck@1.0.0"],
      }),
    });
    expect(detailOf(store, "scan-1").request?.streams).toEqual(["corpcheck"]);
  });

  it("keeps custom ids next to builtins and drops malformed members", () => {
    const store = openStore();
    const malformed = {
      ...requestSnapshot({ detectors: ["agw@1.0.0", "corpcheck@1.0.0"] }),
      streams: ["agw", "corpcheck", "bad id", "oss:fio", ""],
    } as ScanRequestSnapshot;
    openScanWith(store, { request: malformed });
    expect(detailOf(store, "scan-1").request?.streams).toEqual([
      "agw",
      "corpcheck",
    ]);
  });

  it("projects a custom stream run into detectorId and addedStreams", () => {
    const store = openStore();
    openScanWith(store, { request: requestSnapshot() });
    const runId = store.openStreamRun(
      "scan-1",
      "corpcheck",
      "corpcheck@1.0.0",
      "input-fp",
      { startedAt: 1500 },
    );
    const detail = detailOf(store, "scan-1");
    expect(detail.runs).toContainEqual(
      expect.objectContaining({
        runId,
        kind: "stream",
        detectorId: "corpcheck",
      }),
    );
    expect(detail.addedStreams).toEqual([
      { detectorId: "corpcheck", at: 1500 },
    ]);
  });

  it("omits detectorId on stream runs with malformed streamKeys", () => {
    const store = openStore();
    openScanWith(store, { request: requestSnapshot() });
    const badIds = [
      store.openStreamRun("scan-1", "bad key!", "fp", "ifp", {
        startedAt: 1500,
      }),
      store.openStreamRun("scan-1", "corpcheck:garbage", "fp", "ifp", {
        startedAt: 1600,
      }),
      // Noncanonical oss keys streamKeyOf never emits: empty segment,
      // duplicated tool (canonical 'oss:fio'), full set (canonical 'oss').
      store.openStreamRun("scan-1", "oss:", "fp", "ifp", {
        startedAt: 1700,
      }),
      store.openStreamRun("scan-1", "oss:fio+fio", "fp", "ifp", {
        startedAt: 1800,
      }),
      store.openStreamRun("scan-1", "oss:fio+gitleaks", "fp", "ifp", {
        startedAt: 1900,
      }),
    ];
    const detail = detailOf(store, "scan-1");
    for (const runId of badIds) {
      const run = detail.runs.find((r) => r.runId === runId);
      expect(run).toMatchObject({ kind: "stream", status: "running" });
      expect(run).not.toHaveProperty("detectorId");
      expect(run).not.toHaveProperty("streamKey");
    }
    expect(detail.addedStreams).toEqual([]);
  });

  it("projects a canonical oss-subset run as detectorId oss + streamKey", () => {
    const store = openStore();
    openScanWith(store, { request: requestSnapshot() });
    const runId = store.openStreamRun("scan-1", "oss:fio", "fp", "ifp", {
      startedAt: 1500,
    });
    const detail = detailOf(store, "scan-1");
    expect(detail.runs).toContainEqual(
      expect.objectContaining({
        runId,
        kind: "stream",
        detectorId: "oss",
        streamKey: "oss:fio",
      }),
    );
    expect(detail.addedStreams).toEqual([{ detectorId: "oss", at: 1500 }]);
  });
});

describe("buildScanDetail activeJob", () => {
  it("passes through runManager progress with streamActivity", async () => {
    const { openHistory } = await import("@codescan/history");
    const { buildScanDetail, uiReadStoreFrom } = await import("./read.js");
    const store = openHistory(":memory:");
    try {
      store.openScan({
        id: "scan-1",
        targetDir: "/repo",
        streams: ["agw"],
        configHash: "cfg",
        reveal: false,
        total: 0,
        startedAt: 1000,
      });
      const record = store.getScan("scan-1");
      if (record === undefined) throw new Error("expected scan row");
      const progress = {
        done: 1,
        total: 3,
        perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
        streamActivity: { agw: 2000 },
        phase: { name: "scan" },
        at: 3000,
      } as const;
      const detail = buildScanDetail(
        uiReadStoreFrom(store),
        { progress: () => progress } as never,
        record,
      );
      expect(detail.activeJob).toEqual({ ...progress, checkedByAll: 0 });
    } finally {
      store.close();
    }
  });

  it("falls back to the stored snapshot for a foreign running scan", async () => {
    const { openHistory } = await import("@codescan/history");
    const { buildScanDetail, uiReadStoreFrom } = await import("./read.js");
    const store = openHistory(":memory:");
    try {
      const owner = store.acquireRun("scan-1", "foreign-owner", 45_000);
      if (owner === undefined) throw new Error("expected the run lease");
      store.openScan(
        {
          id: "scan-1",
          targetDir: "/repo",
          streams: ["agw"],
          configHash: "cfg",
          reveal: false,
          total: 3,
          startedAt: 1000,
          request: {
            v: 1,
            streams: ["agw"],
            maxFileBytes: 1024,
            inputHashes: {
              internalDomains: "h1",
              roster: "h2",
              customSpecs: "h3",
            },
            detectors: ["agw@1"],
          },
        },
        owner,
      );
      store.updateProgress(
        "scan-1",
        1,
        3,
        owner,
        JSON.stringify({
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: { agw: 2000 },
        }),
      );
      const record = store.getScan("scan-1");
      if (record === undefined) throw new Error("expected scan row");
      const detail = buildScanDetail(uiReadStoreFrom(store), undefined, record);
      expect(detail.activeJob).toMatchObject({
        done: 1,
        total: 3,
        perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
        streamActivity: { agw: 2000 },
        phase: { name: "scan" },
      });
    } finally {
      store.close();
    }
  });

  it("keeps activeJob null for an interrupted running scan", async () => {
    const { openHistory } = await import("@codescan/history");
    const { buildScanDetail, uiReadStoreFrom } = await import("./read.js");
    const store = openHistory(":memory:");
    try {
      store.openScan({
        id: "scan-1",
        targetDir: "/repo",
        streams: ["agw"],
        configHash: "cfg",
        reveal: false,
        total: 3,
        startedAt: 1000,
      });
      store.updateProgress(
        "scan-1",
        1,
        3,
        undefined,
        JSON.stringify({
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: { agw: 2000 },
        }),
      );
      const record = store.getScan("scan-1");
      if (record === undefined) throw new Error("expected scan row");
      const detail = buildScanDetail(uiReadStoreFrom(store), undefined, record);
      expect(detail.interrupted).toBe(true);
      expect(detail.activeJob).toBeNull();
    } finally {
      store.close();
    }
  });
});
