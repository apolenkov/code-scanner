import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it } from "vitest";

import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  PI_REVIEW,
  registerCleanup,
  scanInput,
  tempDir,
} from "./open-history.fixture.js";

registerCleanup();

describe("recordGroup", () => {
  it("persists findings, files and resume keys in one go", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [finding({ engines: ["fio"] })],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.findings("scan-1")).toEqual([finding({ engines: ["fio"] })]);
    expect(store.files("scan-1")).toEqual([
      {
        path: "src/a.ts",
        sha256: "a".repeat(64),
        verdict: "flagged",
        skipReason: undefined,
        streams: new Map([["oss", "checked"]]),
      },
    ]);
    expect(store.completedKeys("scan-1")).toEqual(
      new Set([`${"a".repeat(64)}|oss`]),
    );
  });

  it("persists per-path Pi state and Pi reviews, and no Laya assessment", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    const sha256 = "d".repeat(64);
    const sourceFinding = finding({
      detectors: ["agw"],
      piReviews: [PI_REVIEW],
    });
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["src/a.ts", "src/copy.ts"],
        sha256,
        findings: [sourceFinding],
        perStream: [["pi", "checked"]],
        piSelectionReason: "full-mode",
        piStatus: "checked",
        piReason: "full-mode",
        resumeKeys: [`${sha256}|pi`],
      }),
      { runId },
    );

    expect(store.files("scan-1")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: "src/a.ts",
          piStatus: "checked",
          piReason: "full-mode",
        }),
        expect.objectContaining({
          path: "src/copy.ts",
          piStatus: "checked",
          piReason: "full-mode",
        }),
      ]),
    );
    expect(store.findings("scan-1")).toEqual([sourceFinding]);
    const raw = new DatabaseSync(dbPath);
    try {
      expect(
        raw.prepare("SELECT COUNT(*) AS n FROM laya_assessments").get()?.n,
      ).toBe(0);
    } finally {
      raw.close();
    }

    const pi = store.storedResultsForStream("scan-1", "pi", {
      inputFp: "cfg-1",
    });
    expect(pi.get(`${sha256}|pi`)?.piReviews).toEqual([PI_REVIEW]);
    expect(readFileSync(dbPath).toString("utf8")).not.toContain(
      "UNMASKED_SOURCE_CONTEXT",
    );
  });

  it("unions engine provenance across repeated writes of a stable finding", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ engines: ["fio"] })] }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({ findings: [finding({ engines: ["gitleaks"] })] }),
    );
    store.recordGroup("scan-1", completedGroup({ findings: [finding()] }));

    expect(store.findings("scan-1")[0]?.engines).toEqual(["fio", "gitleaks"]);
  });

  it("persists new duplicate paths when a stable finding is replayed on resume", () => {
    const dbPath = dbPathIn(tempDir());
    const store = openStore(dbPath);
    store.openScan(scanInput({ streams: ["oss", "agw"] }));
    const original = finding({ engines: ["gitleaks"] });
    store.recordGroup(
      "scan-1",
      completedGroup({
        findings: [original],
        perStream: [
          ["oss", "checked"],
          ["agw", "error"],
        ],
      }),
    );
    const paths = ["src/a.ts", "src/copy.ts"];
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths,
        findings: [{ ...original, paths }],
        perStream: [
          ["oss", "checked"],
          ["agw", "checked"],
        ],
        resumeKeys: [`${"a".repeat(64)}|agw`],
      }),
    );
    const reopened = openStore(dbPath);
    expect(reopened.consolidatedFindings("scan-1")).toEqual([
      { ...original, paths },
    ]);
    const files = reopened.consolidatedFiles("scan-1");
    for (const path of paths) {
      expect(files.find((file) => file.path === path)).toMatchObject({
        path,
        verdict: "flagged",
        findingIds: [original.id],
      });
    }
  });

  it("is idempotent — replaying the same group adds nothing", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const group = completedGroup({ findings: [finding()] });
    store.recordGroup("scan-1", group);
    store.recordGroup("scan-1", group);

    expect(store.findings("scan-1")).toHaveLength(1);
    expect(store.files("scan-1")).toHaveLength(1);
    expect(store.completedKeys("scan-1").size).toBe(1);
  });

  it("derives file verdicts: clean, skipped, error", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["clean.ts"],
        sha256: "b".repeat(64),
        resumeKeys: [`${"b".repeat(64)}|oss`],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        resumeKeys: ["path:big.bin|oss"],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["bad.ts"],
        sha256: "c".repeat(64),
        errorCode: "OSS_FAILED",
        resumeKeys: [`${"c".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      {
        path: "bad.ts",
        sha256: "c".repeat(64),
        verdict: "error",
        skipReason: undefined,
        errorCode: "OSS_FAILED",
        streams: new Map([["oss", "checked"]]),
      },
      {
        path: "big.bin",
        sha256: "",
        verdict: "skipped",
        skipReason: "size",
        errorCode: undefined,
        streams: new Map([["oss", "skipped"]]),
      },
      {
        path: "clean.ts",
        sha256: "b".repeat(64),
        verdict: "clean",
        skipReason: undefined,
        errorCode: undefined,
        streams: new Map([["oss", "checked"]]),
      },
    ]);
  });

  it("persists skipped(detector-skip) when a stream skipped the group", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // oss checked clean, pi skipped (cap/gate) — buildVerdicts reports
    // skipped(detector-skip); the file row must match, not claim clean.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [
          ["oss", "checked"],
          ["pi", "skipped"],
        ],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "skipped",
        skipReason: "detector-skip",
      }),
    ]);
  });

  it("keeps the read-phase reason on a pseudo-group with skipped streams", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Oversized file: oss took it (scansSkipped), agw/pi declined — the
    // verdict stays skipped(size), never detector-skip and never clean.
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        perStream: [
          ["oss", "checked"],
          ["agw", "skipped"],
          ["pi", "skipped"],
        ],
        resumeKeys: ["path:big.bin|oss"],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "skipped",
        skipReason: "size",
        streams: new Map([
          ["oss", "skipped"],
          ["agw", "skipped"],
          ["pi", "skipped"],
        ]),
      }),
    ]);
  });

  it("persists a Pi technical skip as detector-skip and keeps full-mode files clean", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // A technical skip is not clean (spec finding-model).
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["capped.ts"],
        sha256: "f".repeat(64),
        perStream: [
          ["oss", "checked"],
          ["agw", "checked"],
          ["laya", "checked"],
        ],
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        piSelectionReason: "full-mode",
        resumeKeys: [`${"f".repeat(64)}|oss`],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["ok.ts"],
        sha256: "0".repeat(64),
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        piStatus: "checked",
        piReason: "full-mode",
        piSelectionReason: "full-mode",
        resumeKeys: [`${"0".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "capped.ts",
        verdict: "skipped",
        skipReason: "detector-skip",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        piSelectionReason: "full-mode",
      }),
      expect.objectContaining({
        path: "ok.ts",
        verdict: "clean",
        skipReason: undefined,
        piStatus: "checked",
        piReason: "full-mode",
      }),
    ]);
  });

  it("keeps error, flagged and read reasons ahead of a technical-skip pi state", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // spec finding-model precedence: error and flagged win over the pi
    // decision; a pseudo-group keeps its read-phase reason (a technical
    // skip stays technical — it is not a selection outcome).
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["bad.ts"],
        sha256: "c".repeat(64),
        perStream: [["oss", "error"]],
        errorCode: "oss-boom",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        resumeKeys: [],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["hot.ts"],
        sha256: "d".repeat(64),
        findings: [finding({ paths: ["hot.ts"] })],
        perStream: [["oss", "checked"]],
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        resumeKeys: [`${"d".repeat(64)}|oss`],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
        resumeKeys: ["path:big.bin|oss"],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        path: "bad.ts",
        verdict: "error",
        skipReason: undefined,
        errorCode: "oss-boom",
      }),
      expect.objectContaining({
        path: "big.bin",
        verdict: "skipped",
        skipReason: "size",
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
      }),
      expect.objectContaining({
        path: "hot.ts",
        verdict: "flagged",
        skipReason: undefined,
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
      }),
    ]);
  });

  it("converges a skipped row to clean when a resume re-checks the stream", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    // Night one: the only stream was gated/skipped — skipped row, no key.
    store.recordGroup(
      "scan-1",
      completedGroup({ perStream: [["pi", "skipped"]], resumeKeys: [] }),
    );
    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "skipped",
        skipReason: "detector-skip",
      }),
    ]);
    // Resume: pi now checks the group — the verdict follows the merged
    // stream map instead of staying skipped forever.
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["pi", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|pi`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({
        verdict: "clean",
        skipReason: undefined,
        streams: new Map([["pi", "checked"]]),
      }),
    ]);
  });

  it("converges an error row to clean when a resume re-checks the stream", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        errorCode: "oss-boom",
        perStream: [["oss", "error"]],
        resumeKeys: [],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        perStream: [["oss", "checked"]],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
    );

    expect(store.files("scan-1")).toEqual([
      expect.objectContaining({ verdict: "clean", skipReason: undefined }),
    ]);
  });
});
