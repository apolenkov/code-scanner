import type { HistoryStore, ScanRecord } from "@codescan/history";

import { LEASE_MS } from "../../../test-utils/async-fixture/test-values.fixture.js";

const TOTAL_FILES = 3;

export interface ActiveProgress {
  readonly done: number;
  readonly total: number;
  readonly perStream: {
    readonly agw: { readonly checked: number; readonly skipped: number; readonly errors: number };
  };
  readonly streamActivity: { readonly agw: number };
  readonly phase: { readonly name: "scan" };
  readonly at: number;
}

export const activeProgress = (): ActiveProgress => ({
  done: 1,
  total: 3,
  perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
  streamActivity: { agw: 2000 },
  phase: { name: "scan" },
  at: 3000,
});

export const progressUpdatePayload = (): string =>
  JSON.stringify({
    perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
    streamActivity: { agw: 2000 },
  });

export const requireScanRecord = (store: HistoryStore): ScanRecord => {
  const record = store.getScan("scan-1");
  if (record === undefined) throw new Error("expected scan row");
  return record;
};

export const openRunningScan = (store: HistoryStore, total: number): void => {
  store.openScan({
    id: "scan-1",
    targetDir: "/repo",
    streams: ["agw"],
    configHash: "cfg",
    reveal: false,
    total,
    startedAt: 1000,
  });
};

export const openForeignRunningScan = (store: HistoryStore): void => {
  const owner = store.acquireRun("scan-1", "foreign-owner", LEASE_MS);
  if (owner === undefined) throw new Error("expected the run lease");
  store.openScan(
    {
      id: "scan-1",
      targetDir: "/repo",
      streams: ["agw"],
      configHash: "cfg",
      reveal: false,
      total: TOTAL_FILES,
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
  store.updateProgress("scan-1", 1, TOTAL_FILES, owner, progressUpdatePayload());
};
