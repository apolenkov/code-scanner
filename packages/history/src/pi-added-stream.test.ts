// A Pi stream added to a scan joins scans.streams only when its run
// completes, yet its file rows are written while it runs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FileVerdict, GroupCompleted } from "@codescan/core";
import { afterEach, describe, expect, it } from "vitest";

import type { HistoryStore } from "./history-store.js";
import { openHistory } from "./index.js";

const dirs: string[] = [];
const stores: HistoryStore[] = [];

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ossOnlyScan = (): HistoryStore => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-pi-added-"));
  dirs.push(dir);
  const store = openHistory(join(dir, "history.db"));
  stores.push(store);
  store.openScan({
    id: "scan-1",
    targetDir: "/repo",
    streams: ["oss"],
    configHash: "cfg-1",
    reveal: false,
    total: 3,
    startedAt: 1000,
  });
  return store;
};

const PI_EXCLUDED = {
  piStatus: "technical-skip",
  piReason: "file-excluded",
} as const;

const READ_VERDICTS: readonly FileVerdict[] = [
  {
    path: "link.ts",
    verdict: "skipped",
    reason: "symlink",
    findingIds: [],
    ...PI_EXCLUDED,
  },
  {
    path: "locked.txt",
    verdict: "error",
    code: "file-read-failed",
    findingIds: [],
    ...PI_EXCLUDED,
  },
];

/** A path-only group: the file was never read, so Pi did not get it. */
const binaryGroup = (): GroupCompleted => {
  const member = {
    path: "logo.png",
    absPath: "/repo/logo.png",
    mode: 0o10_0644,
    sha256: "",
    sizeBytes: 0,
  };
  return {
    sha256: "",
    paths: [member.path],
    resumeKeys: [],
    scan: {
      group: {
        canonical: member,
        members: [member],
        paths: [member.path],
        skippedReason: "binary",
      },
      findings: [],
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      perStream: new Map(),
      ...PI_EXCLUDED,
    },
  };
};

const piStatuses = (store: HistoryStore) =>
  Object.fromEntries(
    store.files("scan-1").map((row) => [row.path, row.streams.get("pi")]),
  );

describe("a pi stream added to an oss scan", () => {
  it("records the files pi never receives while the run is open", () => {
    const store = ossOnlyScan();
    const runId = store.openStreamRun("scan-1", "pi", "pi@1", "cfg-1");
    store.recordReadVerdicts("scan-1", READ_VERDICTS);
    store.recordGroup("scan-1", binaryGroup(), { runId });
    const skipped = {
      "link.ts": "skipped",
      "locked.txt": "skipped",
      "logo.png": "skipped",
    };

    expect(piStatuses(store)).toEqual(skipped);
    store.finishScanRun(runId, { status: "completed", markStream: "pi" });
    expect(piStatuses(store)).toEqual(skipped);
  });
});
