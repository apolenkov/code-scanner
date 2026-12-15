import type { DetectorId } from "@codescan/core";
import type { HistoryFileRow, ScanRequestSnapshot } from "@codescan/history";
import { expect, it } from "vitest";

import {
  detailOf,
  openScanWith,
  openStore,
  requestSnapshot,
} from "../../../test-utils/ui-api/ui-read.fixture.js";
import { coverageFromFiles } from "../read.js";

export function splitStep0001(
  store: import("@codescan/history").HistoryStore,
  badIds: number[],
): void {
  const detail = detailOf(store, "scan-1");
  badIds.forEach((runId) => {
    {
      const run = detail.runs.find((r) => r.runId === runId);
      expect(run).toMatchObject({ kind: "stream", status: "running" });
      expect(run).not.toHaveProperty("detectorId");
      expect(run).not.toHaveProperty("streamKey");
    }
  });
  expect(detail.addedStreams).toEqual([]);
}

export function splitStep0002(
  store: import("@codescan/history").HistoryStore,
  buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail,
  uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore,
): void {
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
}

export function splitStep0003(
  store: import("@codescan/history").HistoryStore,
  buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail,
  uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore,
): void {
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
}

export function splitStep0004(
  store: import("@codescan/history").HistoryStore,
  buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail,
  uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore,
): void {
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
}

export function splitStep0005(): void {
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
}

export interface SplitStep0006Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export function splitStep0007(): void {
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
}

export interface SplitStep0008Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export function splitStep0009(): void {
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
}

export interface SplitStep0010Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export function splitStep0011(): void {
  const store = openStore();
  openScanWith(store, {
    request: requestSnapshot({
      streams: ["corpcheck"],
      detectors: ["corpcheck@1.0.0"],
    }),
  });
  expect(detailOf(store, "scan-1").request?.streams).toEqual(["corpcheck"]);
}

export interface SplitStep0012Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export function splitStep0013(): void {
  const store = openStore();
  const malformed = {
    ...requestSnapshot({ detectors: ["agw@1.0.0", "corpcheck@1.0.0"] }),
    streams: ["agw", "corpcheck", "bad id", "oss:fio", ""],
  } as ScanRequestSnapshot;
  openScanWith(store, { request: malformed });
  expect(detailOf(store, "scan-1").request?.streams).toEqual(["agw", "corpcheck"]);
}

export interface SplitStep0014Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0016Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0018Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0020Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0022Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0024Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0026Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

export interface SplitStep0028Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}
