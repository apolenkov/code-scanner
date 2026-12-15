import type { GroupCompleted } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { expect } from "vitest";

import { completedGroup, request } from "../../test-utils/async-fixture/central-history.fixture.js";
import { beginCentralRun } from "../run.js";

export interface RunIdentity {
  readonly scanId: string;
  readonly runId: number;
}

export const beginInitialResumeRun = (path: string): RunIdentity => {
  const first = beginCentralRun(openHistory(path), new AbortController(), "resume-scan");
  try {
    const runId = first.openScan({
      targetDir: "/repo",
      streams: ["oss"],
      configHash: "resume-fingerprint",
      reveal: false,
      total: 1,
      startedAt: 100,
      request,
    });
    const { scanId } = first;
    first.finish("completed", undefined);
    return { scanId, runId };
  } finally {
    first.close();
  }
};

export const resumeCompletedRun = (path: string): RunIdentity => {
  const resumed = beginCentralRun(openHistory(path), new AbortController(), "resume-scan");
  try {
    const runId = resumed.resumeScan({ startedAt: 200 });
    const { scanId } = resumed;
    resumed.finish("completed", undefined);
    return { scanId, runId };
  } finally {
    resumed.close();
  }
};

const crashedScanInput = () => ({
  targetDir: "/repo",
  streams: ["oss"] as const,
  configHash: "crash-fingerprint",
  reveal: false,
  total: 2,
  startedAt: 100,
  request,
});

export const beginCrashedScan = (path: string): RunIdentity => {
  // The dead writer's clock is pinned in the past, so its heartbeat is
  // already stale for the next owner — no waiting on the lease timeout.
  const deadStore = openHistory(path, { now: () => 1000 });
  const first = beginCentralRun(deadStore, new AbortController(), "crash-scan");
  const runId = first.openScan(crashedScanInput());
  first.onGroupCompleted(completedGroup("committed excerpt"));
  // SIGKILL: the handle dies mid-run without finish or lease release.
  deadStore.close();
  return { scanId: first.scanId, runId };
};

type GroupCanonical = GroupCompleted["scan"]["group"]["canonical"];

const crashedFileRef = (contentHash: string): GroupCanonical => ({
  path: "src/b.ts",
  absPath: "/repo/src/b.ts",
  mode: 0o10_0644,
  sha256: contentHash,
  sizeBytes: 1,
});

const crashedGroupMembers = (
  contentHash: string,
): Pick<GroupCompleted["scan"]["group"], "members" | "paths"> => ({
  members: [crashedFileRef(contentHash)],
  paths: ["src/b.ts"],
});

const crashedScanDetails = (): Pick<
  GroupCompleted["scan"],
  "findings" | "errorCode" | "diagnostics" | "usageByDetector" | "piCalled" | "perStream"
> => ({
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map([["oss", "checked"]]),
});

const recoveredCrashGroup = (contentHash: string): GroupCompleted => ({
  sha256: contentHash,
  paths: ["src/b.ts"],
  scan: {
    group: {
      canonical: crashedFileRef(contentHash),
      ...crashedGroupMembers(contentHash),
    },
    ...crashedScanDetails(),
  },
  resumeKeys: [`${contentHash}|oss`],
});

export const resumeCrashedScan = (path: string): RunIdentity => {
  const resumed = beginCentralRun(openHistory(path), new AbortController(), "crash-scan");
  try {
    const runId = resumed.resumeScan({ startedAt: 200 });
    const { scanId } = resumed;
    const contentHash = "b".repeat(64);
    resumed.onGroupCompleted(recoveredCrashGroup(contentHash));
    resumed.finish("completed", undefined);
    return { scanId, runId };
  } finally {
    resumed.close();
  }
};

export const expectRecoveredCrashHistory = (path: string): void => {
  const reader = openHistory(path);
  try {
    const runs = reader.scanRuns("crash-scan");
    expect(runs.map((run) => run.status)).toEqual(["failed", "completed"]);
    expect(runs[0]?.detail).toEqual({ interrupted: "owner-lease-stale" });
    // The committed group's key survived the crash — the orchestrator
    // skips it; only the unfinished group was re-emitted.
    expect(reader.completedKeys("crash-scan")).toEqual(
      new Set([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]),
    );
    expect(reader.findings("crash-scan")).toHaveLength(1);
    expect(reader.files("crash-scan")).toHaveLength(2);
    expect(reader.getScan("crash-scan")?.status).toBe("completed");
  } finally {
    reader.close();
  }
};
