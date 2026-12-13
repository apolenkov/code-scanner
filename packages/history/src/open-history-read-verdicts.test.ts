import type { DetectorId, FileVerdict, SkipReason } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { GroupStreamStatus } from "./history-store.js";
import {
  completedGroup,
  countProbeRuns,
  dbPathIn,
  finding,
  openStore,
  registerCleanup,
  scanInput,
  tempDir,
} from "./open-history.fixture.js";

registerCleanup();

describe("recordReadVerdicts", () => {
  const readSkipped = (path: string, reason: SkipReason): FileVerdict => ({
    path,
    verdict: "skipped",
    reason,
    findingIds: [],
  });

  it("avoids the stored-findings probe for a new read-phase row", () => {
    const probeRuns = countProbeRuns();
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordReadVerdicts("scan-1", [readSkipped("link.ts", "symlink")]);

    expect(probeRuns()).toBe(0);
  });

  it("persists read-phase skipped/error rows with every stream skipped", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordReadVerdicts("scan-1", [
      {
        path: "gone.txt",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);

    // The files never reached a detector — every enabled stream reads
    // "skipped", mirroring the coverage counters; no resume keys exist
    // (nothing ran, nothing to re-run).
    expect(store.files("scan-1")).toEqual([
      {
        path: "gone.txt",
        sha256: "",
        piStatus: "technical-skip",
        piReason: "file-excluded",
        verdict: "error",
        skipReason: undefined,
        errorCode: "file-read-failed",
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "skipped"],
          ["pi", "skipped"],
        ]),
      },
      {
        path: "link.ts",
        sha256: "",
        piStatus: "technical-skip",
        piReason: "file-excluded",
        verdict: "skipped",
        skipReason: "symlink",
        errorCode: undefined,
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "skipped"],
          ["pi", "skipped"],
        ]),
      },
    ]);
    expect(store.completedKeys("scan-1")).toEqual(new Set());
    expect(store.findings("scan-1")).toEqual([]);
  });

  it("is idempotent — replaying the same batch rewrites identical rows", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const batch: readonly FileVerdict[] = [
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
      },
    ];
    store.recordReadVerdicts("scan-1", batch);
    store.recordReadVerdicts("scan-1", batch);

    expect(store.files("scan-1")).toHaveLength(1);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "skipped", skipReason: "symlink" }),
    ]);
  });

  it("keeps the read reason over a pi technical-skip state", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Excluded before grouping: the read verdict stays skipped(size)
    // while the pi columns carry the technical skip (spec
    // scan-orchestration-pi: a technical skip is not a selection decision).
    store.recordReadVerdicts("scan-1", [
      {
        path: "huge.bin",
        verdict: "skipped",
        reason: "size",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "huge.bin",
        verdict: "skipped",
        skipReason: "size",
        piStatus: "technical-skip",
        piReason: "file-excluded",
      }),
    ]);
  });

  it("keeps a checked pi when a resumed run without pi fails to read the file", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));
    const path = "checked.ts";
    const runId = store.openStreamRun("scan-1", "pi", "pi@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: [path],
        piStatus: "checked",
        perStream: [["pi", "checked"]],
        resumeKeys: [],
      }),
      { runId },
    );
    store.finishScanRun(runId, { status: "completed", markStream: "pi" });
    expect(store.files("scan-1")[0]?.streams.get("pi")).toBe("checked");

    // The resume re-reads the path with the oss stream only. The read
    // fails, so the write carries no pi verdict of its own.
    store.resumeScan("scan-1", { startedAt: 2000 });
    store.recordReadVerdicts("scan-1", [
      { path, verdict: "error", code: "file-read-failed", findingIds: [] },
      {
        path: "new.ts",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
      },
    ]);

    const files = store.files("scan-1");
    const row = files.find((file) => file.path === path);
    expect(row?.verdict).toBe("error");
    expect(row?.piStatus).toBe("checked");
    expect(row?.streams.get("pi")).toBe("checked");
    const fresh = files.find((file) => file.path === "new.ts");
    expect(fresh?.verdict).toBe("error");
    expect(fresh?.streams.has("pi")).toBe(false);
  });

  it("keeps a stored Pi state when a run without Pi re-reads the path", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const link = readSkipped("link.ts", "symlink");
    // A run without Pi records no Pi state; a Pi run stamps the
    // exclusion; a stream added later without Pi re-reads the path and
    // must not erase it (spec dashboard-history-coverage).
    store.recordReadVerdicts("scan-1", [link]);
    store.recordReadVerdicts("scan-1", [
      { ...link, piStatus: "technical-skip", piReason: "file-excluded" },
    ]);
    store.recordReadVerdicts("scan-1", [link]);

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "link.ts",
        skipReason: "symlink",
        piStatus: "technical-skip",
        piReason: "file-excluded",
      }),
    ]);
  });

  it("converges a read-phase row when the path later completes a group", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: the file was absent from the worktree.
    store.recordReadVerdicts("scan-1", [
      {
        path: "gone.txt",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
      },
    ]);
    // Night two: it exists again and scans clean — the row converges,
    // the stale error code clears and the "" sha256 picks up the real
    // hash the group emission carries.
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["gone.txt"],
        sha256: "d".repeat(64),
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        resumeKeys: [`${"d".repeat(64)}|oss`, `${"d".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "gone.txt",
        sha256: "d".repeat(64),
        verdict: "clean",
        errorCode: undefined,
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
    ]);
  });

  it("keeps a flagged row flagged under a later read-phase skip", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: the file was scanned and flagged.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding()],
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    // Night two: it became a symlink — findings are never deleted, so the
    // row stays flagged; the streams map reflects this run's skip.
    store.recordReadVerdicts("scan-1", [
      {
        path: "src/a.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "src/a.ts",
        verdict: "flagged",
        skipReason: undefined,
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "skipped"],
          ["pi", "skipped"],
        ]),
      }),
    ]);
  });

  it("throws on an unknown scan id", () => {
    const store = openStore(dbPathIn(tempDir()));
    expect(() =>
      store.recordReadVerdicts("ghost", [readSkipped("x.ts", "symlink")]),
    ).toThrow(/unknown scan/);
  });
});

describe("stored-findings probe", () => {
  it("never runs the json_each probe for clean, skipped or flagged rows", () => {
    const probeRuns = countProbeRuns();
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({ paths: ["clean.ts"], sha256: "b".repeat(64) }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        perStream: [["oss", "skipped"]],
        resumeKeys: [],
      }),
    );
    const flaggedGroup = completedGroup({
      paths: ["flag.ts"],
      sha256: "c".repeat(64),
      findings: [finding({ paths: ["flag.ts"] })],
      resumeKeys: [`${"c".repeat(64)}|oss`],
    });
    store.recordGroup("scan-1", flaggedGroup);
    // A replay over the now-flagged row — the stored verdict answers.
    store.recordGroup("scan-1", flaggedGroup);

    expect(probeRuns()).toBe(0);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ path: "big.bin", verdict: "skipped" }),
      expect.objectContaining({ path: "clean.ts", verdict: "clean" }),
      expect.objectContaining({ path: "flag.ts", verdict: "flagged" }),
    ]);
  });

  it("probes only when a prior error row may hide stored findings", () => {
    const probeRuns = countProbeRuns();
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Writing an error row probes nothing — there is no prior row.
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    expect(probeRuns()).toBe(0);
    // The retried-and-cleared emission is the one case that must look:
    // findings stored under the error verdict decide flagged vs clean.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["agw", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(probeRuns()).toBe(1);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean" }),
    ]);
  });
});
