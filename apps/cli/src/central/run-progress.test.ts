import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";
import { beginCentralRun } from "./run.js";

const dirs = createMutableArray<string>();

afterEach(() => {
  dirs.splice(0).forEach((dir) => {
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("CentralRun.onProgress snapshot", () => {
  it("writes perStream and stamps movement in the same update", () => {
    const dir = mkdtempSync(join(tmpdir(), "code-scanner-central-progress-"));
    dirs.push(dir);
    const store = openHistory(join(dir, "history.db"));
    const run = beginCentralRun(store, new AbortController(), "scan-1");
    try {
      run.openScan({
        targetDir: "/repo",
        streams: ["agw", "pi"],
        configHash: "cfg",
        reveal: false,
        ...splitObject0001(),
      });
      splitStep0018(run, store);
    } finally {
      run.close();
    }
  });
});

function splitStep0001(store: import("@codescan/history").HistoryStore): void {
  const progress = store.getScan("scan-1")?.progress;
  expect(progress?.perStream.agw).toEqual({
    checked: 1,
    skipped: 0,
    errors: 0,
  });
  expect(typeof progress?.streamActivity.agw).toBe("number");
  expect(progress?.streamActivity.pi).toBeUndefined();
}

function splitStep0002(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  run.onProgress({
    done: 1,
    total: 2,
    pending: 1,
    perStream: {
      agw: { checked: 1, skipped: 0, errors: 0 },
      pi: { checked: 0, skipped: 0, errors: 0 },
      oss: { checked: 0, skipped: 0, errors: 0 },
    },
    phase: "scan",
  });
  splitStep0001(store);
}

function splitStep0003(
  store: import("@codescan/history").HistoryStore,
  run: import("./run.js").CentralRun,
): void {
  expect(store.getScan("scan-1")?.progress).toEqual({
    perStream: {
      agw: { checked: 0, skipped: 0, errors: 0 },
      pi: { checked: 0, skipped: 0, errors: 0 },
      oss: { checked: 0, skipped: 0, errors: 0 },
    },
    streamActivity: {},
  });
  splitStep0002(run, store);
}

function splitStep0004(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  run.onProgress({
    done: 0,
    total: 2,
    pending: 2,
    perStream: {
      agw: { checked: 0, skipped: 0, errors: 0 },
      pi: { checked: 0, skipped: 0, errors: 0 },
      oss: { checked: 0, skipped: 0, errors: 0 },
    },
    phase: "scan",
  });
  splitStep0003(store, run);
}

function splitStep0005(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0004(run, store);
}

function splitStep0006(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0005(run, store);
}

function splitStep0007(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0006(run, store);
}

function splitStep0008(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0007(run, store);
}

function splitStep0009(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0008(run, store);
}

function splitStep0010(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0009(run, store);
}

function splitStep0011(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0010(run, store);
}

function splitStep0012(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0011(run, store);
}

function splitStep0013(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0012(run, store);
}

function splitStep0014(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0013(run, store);
}

function splitStep0015(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0014(run, store);
}

function splitStep0016(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0015(run, store);
}

function splitStep0017(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0016(run, store);
}

function splitStep0018(
  run: import("./run.js").CentralRun,
  store: import("@codescan/history").HistoryStore,
): void {
  splitStep0017(run, store);
}

type SplitObject0001Type = Pick<
  Omit<import("@codescan/history").OpenScanInput, "id" | "request"> & {
    readonly request: import("@codescan/history").ScanRequestSnapshot;
  },
  "total" | "startedAt" | "request"
>;
function splitObject0001(): SplitObject0001Type {
  return {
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
}
