import type { DetectorId } from "@codescan/core";
import type { HistoryFileRow } from "@codescan/history";
import { afterEach, expect, it } from "vitest";

import {
  cleanupFixtures,
  detailOf,
  openScanWith,
  openStore,
  requestSnapshot,
} from "../../test-utils/ui-api/ui-read.fixture.js";
import { buildScanDetail, coverageFromFiles, uiReadStoreFrom } from "./read.js";
import {
  malformedRequestSnapshot,
  openMalformedStreamRuns,
} from "./read-scan-detail-test/custom-stream-fixtures.fixture.js";
import {
  activeProgress,
  openForeignRunningScan,
  openRunningScan,
  progressUpdatePayload,
  requireScanRecord,
} from "./read-scan-detail-test/scan-progress-fixtures.fixture.js";

afterEach(cleanupFixtures);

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
  expect(Object.getOwnPropertyDescriptor(coverage, "__proto__")?.value).toEqual({
    checked: 1,
    skipped: 0,
    errors: 0,
  });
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
  openScanWith(store, { request: malformedRequestSnapshot() });
  expect(detailOf(store, "scan-1").request?.streams).toEqual(["agw", "corpcheck"]);
});

it("projects a custom stream run into detectorId and addedStreams", () => {
  const store = openStore();
  openScanWith(store, { request: requestSnapshot() });
  const runId = store.openStreamRun("scan-1", "corpcheck", "corpcheck@1.0.0", "input-fp", {
    startedAt: 1500,
  });
  const detail = detailOf(store, "scan-1");
  expect(detail.runs).toContainEqual(
    expect.objectContaining({
      runId,
      kind: "stream",
      detectorId: "corpcheck",
    }),
  );
  expect(detail.addedStreams).toEqual([{ detectorId: "corpcheck", at: 1500 }]);
});

it("omits detectorId on stream runs with malformed streamKeys", () => {
  const store = openStore();
  openScanWith(store, { request: requestSnapshot() });
  const badIds = openMalformedStreamRuns(store);
  const detail = detailOf(store, "scan-1");
  badIds.forEach((runId) => {
    const run = detail.runs.find((candidate) => candidate.runId === runId);
    expect(run).toMatchObject({ kind: "stream", status: "running" });
    expect(run).not.toHaveProperty("detectorId");
    expect(run).not.toHaveProperty("streamKey");
  });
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

it("passes through runManager progress with streamActivity", () => {
  const store = openStore();
  openRunningScan(store, 0);
  const record = requireScanRecord(store);
  const progress = activeProgress();
  const detail = buildScanDetail(
    uiReadStoreFrom(store),
    { progress: () => progress } as never,
    record,
  );
  expect(detail.activeJob).toEqual({ ...progress, checkedByAll: 0 });
});

it("falls back to the stored snapshot for a foreign running scan", () => {
  const store = openStore();
  openForeignRunningScan(store);
  const record = requireScanRecord(store);
  const detail = buildScanDetail(uiReadStoreFrom(store), undefined, record);
  expect(detail.activeJob).toMatchObject({
    done: 1,
    total: 3,
    perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
    streamActivity: { agw: 2000 },
    phase: { name: "scan" },
  });
});

it("keeps activeJob null for an interrupted running scan", () => {
  const store = openStore();
  openRunningScan(store, 3);
  store.updateProgress("scan-1", 1, 3, undefined, progressUpdatePayload());
  const record = requireScanRecord(store);
  const detail = buildScanDetail(uiReadStoreFrom(store), undefined, record);
  expect(detail.interrupted).toBe(true);
  expect(detail.activeJob).toBeNull();
});
