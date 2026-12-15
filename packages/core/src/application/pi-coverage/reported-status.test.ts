// Spec finding-model "coverage of an unread file": a repo-side result on a
// file that was never read counts as a skip; errors stay errors.

import { describe, expect, it } from "vitest";

import { sumCoverage } from "../safe-diagnostic/scan-aggregation.js";
import { createProgressTracker } from "../scan-progress/scan-progress.js";
import type { DedupeGroup, GroupScan, StreamStatus } from "../scan-stream-control/scan-types.js";

const unread = (status: StreamStatus): GroupScan => {
  const member = {
    path: "big.bin",
    absPath: "/repo/big.bin",
    mode: 0o10_0644,
    sha256: "",
    sizeBytes: 0,
  };
  const group: DedupeGroup = {
    canonical: member,
    members: [member],
    paths: [member.path],
    skippedReason: "size",
  };
  return {
    group,
    findings: [],
    errorCode: status === "error" ? "oss-gitleaks-spawn" : undefined,
    diagnostics: [],
    usageByDetector: new Map(),
    piCalled: false,
    perStream: new Map([["oss", status]]),
  };
};

describe("coverage of a file that was never read", () => {
  it.each([
    ["checked", { checked: 0, skipped: 1, errors: 0 }],
    ["error", { checked: 0, skipped: 0, errors: 1 }],
  ] as const)("reports %s in coverage and live progress", (status, counts) => {
    const scan = unread(status);
    expect(sumCoverage([scan], ["oss"], []).oss).toEqual(counts);
    const tracker = createProgressTracker(["oss"], undefined);
    tracker.begin({ total: 1, readSkipped: 0 });
    const progress = tracker.complete(scan);
    expect(progress.perStream.oss).toEqual(counts);
    expect(progress.done).toBe(status === "checked" ? 1 : 0);
  });
});
