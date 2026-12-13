import type { DetectorId } from "@codescan/core";
import { FINDING_ENGINE_IDS, FINDING_RULE_IDS } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { GroupStreamStatus } from "./history-store.js";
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
  it.each([
    { source: "gitleaks", rechecked: "fio", retained: true },
    { source: "fio", rechecked: "gitleaks", retained: true },
    { source: "gitleaks", rechecked: "gitleaks", retained: false },
    { source: "fio", rechecked: "fio", retained: false },
  ] as const)(
    "keeps scan-run $source findings when only $rechecked is checked",
    ({ source, rechecked, retained }) => {
      const store = openStore(dbPathIn(tempDir()));
      store.openScan(scanInput({ streams: ["oss"] }));
      const sha = "a".repeat(64);
      const original = finding({
        engines: [source],
        kind: source === "fio" ? "person-name" : "credential-secret",
      });
      store.recordGroup(
        "scan-1",
        completedGroup({
          findings: [original],
          perStream: [["oss", "checked"]],
          resumeKeys: [`${sha}|oss:${source}`],
        }),
      );
      const runId = store.openStreamRun(
        "scan-1",
        `oss:${rechecked}`,
        "oss@1",
        "cfg-1",
      );
      store.recordGroup(
        "scan-1",
        completedGroup({
          perStream: [["oss", "checked"]],
          resumeKeys: [`${sha}|oss:${rechecked}`],
        }),
        { runId },
      );
      store.finishScanRun(runId, { status: "completed" });
      expect(store.consolidatedFindings("scan-1").map((f) => f.id)).toEqual(
        retained ? [original.id] : [],
      );
      expect(store.consolidatedFiles("scan-1")[0]?.verdict).toBe(
        retained ? "flagged" : "clean",
      );
    },
  );

  it("a clean same-SHA recheck leaves the file clean when no other stream flagged it", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const sha = "a".repeat(64);
    const key = `${sha}|oss:fio`;
    const run1 = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        errorCode: "finding-invalid",
        findings: [finding({ id: "partial-finding", engines: ["fio"] })],
        perStream: [["oss", "error"]],
        resumeKeys: [],
      }),
      { runId: run1 },
    );
    store.finishScanRun(run1, { status: "failed" });
    const run2 = store.openStreamRun("scan-1", "oss:fio", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        perStream: [["oss", "checked"]],
        resumeKeys: [key],
      }),
      { runId: run2 },
    );
    expect(store.consolidatedFindings("scan-1")).toEqual([]);
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean" }),
    ]);
  });

  it("clears a stale error to flagged when a resume succeeds over stored findings", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: findings stored AND a agw error → row "error" (matches
    // the run's files[] verdict).
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        findings: [finding({ detectors: ["oss"], detectorVersion: "o@1" })],
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error" }),
    ]);
    // Night two: agw re-checked clean. The merged stream map has no
    // error left — the already-persisted finding now flags the file.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [
          ["oss", "checked"],
          ["agw", "checked"],
        ],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "flagged", skipReason: undefined }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("stores error over a previously flagged row when a retry emission errors", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));
    // A later emission re-runs a stream that now fails: the current
    // errorCode still wins over the stored finding — same precedence as
    // buildVerdicts — so the row converges to "error", findings kept.
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "agw-deadline",
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
        resumeKeys: [],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "error", skipReason: undefined }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(1);
  });

  it("merges streams_json across emissions — later emission wins per stream", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss"] }));
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );
    // Resume with a newly added stream emits the group again — its row
    // must accumulate both streams' outcomes, not keep only the first map.
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ detectors: ["pi"], detectorVersion: "pi@1" })],
        perStream: [["pi", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "flagged",
        streams: new Map<DetectorId, GroupStreamStatus>([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      }),
    ]);
  });

  it("resets prior stream coverage when the file content changes", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ streams: ["oss", "pi", "agw"] }));
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "a".repeat(64),
        findings: [finding({ detectors: ["oss"] })],
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
      }),
    );

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "b".repeat(64),
        findings: [
          finding({ detectors: ["agw"], detectorVersion: "agw@1.0.0" }),
        ],
        perStream: [["agw", "checked"]],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        sha256: "b".repeat(64),
        verdict: "flagged",
        streams: new Map<DetectorId, GroupStreamStatus>([["agw", "checked"]]),
      }),
    ]);
    expect(store.findings("scan-1")).toHaveLength(2);
    expect(store.consolidatedFindings("scan-1")).toEqual([
      expect.objectContaining({
        id: "0123456789abcdef",
        detectors: ["agw"],
        detectorVersion: "agw@1.0.0",
      }),
    ]);
    expect(store.staleFindingsCount("scan-1")).toBe(1);
  });

  it("stores '…' instead of the excerpt on reveal scans", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput({ reveal: true }));
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ excerpt: "plaintext-secret" })] }),
    );

    const findings = store.findings("scan-1");
    expect(findings).toHaveLength(1);
    expect(findings[0]?.excerpt).toBe("…");
    // The store keeps the finding's metadata — only the excerpt degrades.
    expect(findings[0]?.detectorVersion).toBe("oss@1.0.0");
  });

  it("keeps every shared engine/rule id through conflict-merge (constants parity)", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Write bare, then re-emit carrying the id — the ON CONFLICT union
    // keeps it only if the write-side IN-list tracks the shared
    // constants; a literal stale list would silently drop a new id.
    for (const engine of FINDING_ENGINE_IDS) {
      const id = `engine-${engine}`;
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id })] }),
      );
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id, engines: [engine] })] }),
      );
      expect(
        store.findings("scan-1").find((f) => f.id === id)?.engines,
      ).toEqual([engine]);
    }
    for (const ruleId of FINDING_RULE_IDS) {
      const id = `rule-${ruleId}`;
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id })] }),
      );
      store.recordGroup(
        "scan-1",
        completedGroup({ findings: [finding({ id, ruleId })] }),
      );
      expect(store.findings("scan-1").find((f) => f.id === id)?.ruleId).toBe(
        ruleId,
      );
    }
  });

  it("throws on an unknown scan id", () => {
    const store = openStore(dbPathIn(tempDir()));
    expect(() => store.recordGroup("ghost", completedGroup())).toThrow(
      /unknown scan/,
    );
  });
});
