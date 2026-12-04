import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { beginCentralRun } from "./central-run.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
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
      });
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
      expect(store.getScan("scan-1")?.progress).toEqual({
        perStream: {
          agw: { checked: 0, skipped: 0, errors: 0 },
          pi: { checked: 0, skipped: 0, errors: 0 },
          oss: { checked: 0, skipped: 0, errors: 0 },
        },
        streamActivity: {},
      });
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
      const progress = store.getScan("scan-1")?.progress;
      expect(progress?.perStream.agw).toEqual({
        checked: 1,
        skipped: 0,
        errors: 0,
      });
      expect(typeof progress?.streamActivity.agw).toBe("number");
      expect(progress?.streamActivity.pi).toBeUndefined();
    } finally {
      run.close();
    }
  });
});
