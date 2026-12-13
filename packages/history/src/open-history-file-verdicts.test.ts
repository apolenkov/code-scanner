import { describe, expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  registerCleanup,
  scanInput,
  tempDir,
} from "./open-history.fixture.js";

registerCleanup();

describe("recordGroup", () => {
  it("upgrades a file to flagged when a later emission brings findings", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // First run: only the oss stream checked the group, nothing found.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [],
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    // Resume with the same scan id: the pi stream now checks the group
    // and finds something — the file row must not stay "clean".
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ detectors: ["pi"], detectorVersion: "pi@1" })],
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        resumeKeys: [`${"a".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "flagged" }),
    ]);
    expect(store.completedKeys("scan-1")).toEqual(
      new Set([`${"a".repeat(64)}|oss`, `${"a".repeat(64)}|pi`]),
    );
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("upgrades an error verdict to flagged when a resume brings findings", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // First run: the only stream errored → the group lands as "error".
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    // Resume re-checked the stream and produced findings — the file row
    // must converge to "flagged", not stay "error" forever.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ detectors: ["agw"], detectorVersion: "p@1" })],
        perStream: [["agw", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "flagged" }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("persists the group error code in files.error_code", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "error",
        errorCode: "agw-deadline",
      }),
    ]);
  });

  it("keeps the stored error code while a merged stream stays errored", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: agw errors → row error(agw-deadline).
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    // Night two: an emission for a different stream carries no errorCode
    // of its own; the merged map still has agw errored — the row keeps
    // both the verdict and the code.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "error",
        errorCode: "agw-deadline",
      }),
    ]);
  });

  it("clears error_code when the row converges off error", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [["agw", "error"]],
        resumeKeys: [],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["agw", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean", errorCode: undefined }),
    ]);
  });

  it("stores error when one emission carries both findings and a stream error", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // oss flagged a credential while agw timed out in the same emission:
    // buildVerdicts reports "error" (errorCode beats findingIds), so the
    // file row must match — the findings still persist underneath.
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        findings: [finding({ detectors: ["oss"], detectorVersion: "o@1" })],
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error" }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("a clean same-SHA recheck of the same stream supersedes its partial finding and keeps other streams", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const sha = "a".repeat(64);
    const partial = finding({ id: "partial-finding", engines: ["fio"] });
    const key = `${sha}|oss:fio`;
    const firstRun = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");

    // A mixed invalid response remains visible, but does not complete the
    // subset stream and therefore cannot become resume evidence.
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        errorCode: "finding-invalid",
        findings: [partial],
        perStream: [["oss", "error"]],
        resumeKeys: [],
      }),
      { runId: firstRun },
    );
    expect(
      store.completedKeysForStream("scan-1", "oss:fio", {
        inputFp: "cfg-1",
        detectorFp: "oss@1",
      }),
    ).toEqual(new Set());
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error" }),
    ]);
    store.finishScanRun(firstRun, { status: "failed" });

    // Another stream's finding on the same bytes must survive the recheck.
    const other = finding({
      id: "other-stream-finding",
      detectors: ["agw"],
      detectorVersion: "p@1",
    });
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        findings: [other],
        perStream: [["agw", "checked"]],
        resumeKeys: [`${sha}|agw`],
      }),
    );

    // The clean recheck of the SAME stream+sha supersedes its partial
    // finding in the consolidated view; the raw row stays auditable.
    const retryRun = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        perStream: [["oss", "checked"]],
        resumeKeys: [key],
      }),
      { runId: retryRun },
    );
    store.finishScanRun(retryRun, { status: "completed" });

    expect(
      store.completedKeysForStream("scan-1", "oss:fio", {
        inputFp: "cfg-1",
        detectorFp: "oss@1",
      }),
    ).toEqual(new Set([key]));
    expect(store.consolidatedFindings("scan-1").map((f) => f.id)).toEqual([
      "other-stream-finding",
    ]);
    expect(
      store
        .findings("scan-1")
        .map((f) => f.id)
        .sort(),
    ).toEqual(["other-stream-finding", "partial-finding"]);
    expect(store.consolidatedFiles("scan-1")[0]?.findingIds).toEqual([
      "other-stream-finding",
    ]);
  });
});
