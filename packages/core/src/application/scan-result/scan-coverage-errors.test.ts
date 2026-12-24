// Coverage counters (spec finding-model "read error in stream coverage"):
// a file cut before detection counts as an error when it could not be read
// and as skipped for every other pre-detection reason.

import { describe, expect, it } from "vitest";

import type { FileVerdict } from "../../index.js";
import { createProgressTracker } from "../scan-progress/scan-progress.js";
import { sumCoverage } from "./scan-aggregation.js";

const readError: FileVerdict = {
  path: "locked.txt",
  verdict: "error",
  code: "file-read-failed",
  findingIds: [],
};

const symlinkSkip: FileVerdict = {
  path: "link.ts",
  verdict: "skipped",
  reason: "symlink",
  findingIds: [],
};

describe("sumCoverage: pre-detection verdicts", () => {
  it("counts a read error in errors and a symlink skip in skipped for every stream", () => {
    const coverage = sumCoverage([], ["oss", "agw"], [readError, symlinkSkip]);
    (["oss", "agw"] as const).forEach((id) => {
      expect(coverage[id]).toEqual({ checked: 0, skipped: 1, errors: 1 });
    });
  });

  it("matches the live progress counters", () => {
    const tracker = createProgressTracker(["oss"], undefined);
    expect(tracker.begin({ total: 0, readSkipped: 1, files: 2, readErrors: 1 }).perStream).toEqual(
      sumCoverage([], ["oss"], [readError, symlinkSkip]),
    );
  });
});
