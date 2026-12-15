import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HistoryStore, OpenScanInput, ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import { beginCentralRun, type CentralRun } from "./run.js";

const dirs = createMutableArray<string>();

afterEach(() => {
  dirs.splice(0).forEach((dir) => {
    rmSync(dir, { recursive: true, force: true });
  });
});

type ProgressScanOptions = Pick<
  Omit<OpenScanInput, "id" | "request"> & {
    readonly request: ScanRequestSnapshot;
  },
  "total" | "startedAt" | "request"
>;

interface ProgressContext {
  readonly run: CentralRun;
  readonly store: HistoryStore;
}

const progressScanOptions: ProgressScanOptions = {
  total: 2,
  startedAt: 1000,
  request: {
    v: 1,
    streams: ["agw", "pi"],
    judge: "off",
    maxFileBytes: 1024,
    inputHashes: {
      internalDomains: "h1",
      roster: "h2",
      customSpecs: "h3",
    },
    detectors: ["agw@1", "pi@1"],
  },
};

const emptyPerStream = {
  agw: { checked: 0, skipped: 0, errors: 0 },
  pi: { checked: 0, skipped: 0, errors: 0 },
  oss: { checked: 0, skipped: 0, errors: 0 },
};

const createProgressRun = (): ProgressContext => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-central-progress-"));
  dirs.push(dir);
  const store = openHistory(join(dir, "history.db"));
  const run = beginCentralRun(store, new AbortController(), "scan-1");
  run.openScan({
    targetDir: "/repo",
    streams: ["agw", "pi"],
    configHash: "cfg",
    reveal: false,
    ...progressScanOptions,
  });
  return { run, store };
};

const reportInitialProgress = (run: CentralRun): void => {
  run.onProgress({
    done: 0,
    total: 2,
    pending: 2,
    perStream: emptyPerStream,
    phase: "scan",
  });
};

const reportAgwProgress = (run: CentralRun): void => {
  run.onProgress({
    done: 1,
    total: 2,
    pending: 1,
    perStream: {
      ...emptyPerStream,
      agw: { checked: 1, skipped: 0, errors: 0 },
    },
    phase: "scan",
  });
};

const expectInitialProgress = (store: HistoryStore): void => {
  expect(store.getScan("scan-1")?.progress).toEqual({
    perStream: emptyPerStream,
    streamActivity: {},
  });
};

const expectAgwProgress = (store: HistoryStore): void => {
  const progress = store.getScan("scan-1")?.progress;
  expect(progress?.perStream.agw).toEqual({
    checked: 1,
    skipped: 0,
    errors: 0,
  });
  expect(typeof progress?.streamActivity.agw).toBe("number");
  expect(progress?.streamActivity.pi).toBeUndefined();
};

describe("CentralRun.onProgress snapshot", () => {
  it("writes perStream and stamps movement in the same update", () => {
    const { run, store } = createProgressRun();
    try {
      reportInitialProgress(run);
      expectInitialProgress(store);
      reportAgwProgress(run);
      expectAgwProgress(store);
    } finally {
      run.close();
    }
  });
});
