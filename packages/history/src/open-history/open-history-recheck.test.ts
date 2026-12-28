import type { DetectorId, Finding } from "@codescan/core";
import { FINDING_ENGINE_IDS, FINDING_RULE_IDS } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { GroupStreamStatus, HistoryStore } from "../history-store.js";
import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  scanInput,
  tempDir,
} from "./open-history.fixture.js";

interface EngineRecheckSpec {
  readonly source: "fio" | "gitleaks";
  readonly rechecked: "fio" | "gitleaks";
  readonly retained: boolean;
}

const ENGINE_RECHECKS = [
  { source: "gitleaks", rechecked: "fio", retained: true },
  { source: "fio", rechecked: "gitleaks", retained: true },
  { source: "gitleaks", rechecked: "gitleaks", retained: false },
  { source: "fio", rechecked: "fio", retained: false },
] as const satisfies readonly EngineRecheckSpec[];

const recordEngineRechecks = (store: HistoryStore, spec: EngineRecheckSpec): Finding => {
  const sha = "a".repeat(64);
  const original = finding({
    engines: [spec.source],
    kind: spec.source === "fio" ? "person-name" : "credential-secret",
  });
  store.recordGroup(
    "scan-1",
    completedGroup({
      findings: [original],
      perStream: [["oss", "checked"]],
      resumeKeys: [`${sha}|oss:${spec.source}`],
    }),
  );
  const runId = store.openStreamRun("scan-1", `oss:${spec.rechecked}`, "oss@1", "cfg-1");
  store.recordGroup(
    "scan-1",
    completedGroup({
      perStream: [["oss", "checked"]],
      resumeKeys: [`${sha}|oss:${spec.rechecked}`],
    }),
    { runId },
  );
  store.finishScanRun(runId, { status: "completed" });
  return original;
};

const runEngineRecheck = ({ source, rechecked, retained }: EngineRecheckSpec): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["oss"] }));
  const original = recordEngineRechecks(store, { source, rechecked, retained });
  expect(store.consolidatedFindings("scan-1").map((f) => f.id)).toEqual(
    retained ? [original.id] : [],
  );
  expect(store.consolidatedFiles("scan-1")[0]?.verdict).toBe(retained ? "flagged" : "clean");
};

const engineRecheckTest = (): void => {
  it.each(ENGINE_RECHECKS)(
    "keeps scan-run $source findings when only $rechecked is checked",
    runEngineRecheck,
  );
};

const recordCleanRecheck = (store: HistoryStore, sha: string, key: string): void => {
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
};

const runCleanRecheck = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  const sha = "a".repeat(64);
  recordCleanRecheck(store, sha, `${sha}|oss:fio`);
  expect(store.consolidatedFindings("scan-1")).toEqual([]);
  expect(store.files("scan-1")).toEqual([expect.objectContaining({ verdict: "clean" })]);
};

const cleanRecheckTest = (): void => {
  it(
    "a clean same-SHA recheck leaves the file clean when no other stream flagged it",
    runCleanRecheck,
  );
};

const recordErrorFindings = (store: HistoryStore): void => {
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
  expect(store.files("scan-1")).toEqual([expect.objectContaining({ verdict: "error" })]);
};

const recordCleanAgwRecheck = (store: HistoryStore): void => {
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
};

const runStaleErrorCleared = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  recordErrorFindings(store);
  recordCleanAgwRecheck(store);

  expect(store.files("scan-1")).toEqual([
    expect.objectContaining({ verdict: "flagged", skipReason: undefined }),
  ]);
  expect(store.findings("scan-1")).toHaveLength(1);
};

const staleErrorClearedTest = (): void => {
  it(
    "clears a stale error to flagged when a resume succeeds over stored findings",
    runStaleErrorCleared,
  );
};

const runErrorOverFlagged = (): void => {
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
};

const errorOverFlaggedTest = (): void => {
  it(
    "stores error over a previously flagged row when a retry emission errors",
    runErrorOverFlagged,
  );
};

const runMergedStreams = (): void => {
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
};

const mergedStreamsTest = (): void => {
  it("merges streams_json across emissions — later emission wins per stream", runMergedStreams);
};

const recordTwoContentVersions = (store: HistoryStore): void => {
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
      findings: [finding({ detectors: ["agw"], detectorVersion: "agw@1.0.0" })],
      perStream: [["agw", "checked"]],
    }),
  );
};

const runContentChange = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["oss", "pi", "agw"] }));
  recordTwoContentVersions(store);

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
};

const contentChangeTest = (): void => {
  it("resets prior stream coverage when the file content changes", runContentChange);
};

const runReveal = (): void => {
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
};

const revealTest = (): void => {
  it("stores '…' instead of the excerpt on reveal scans", runReveal);
};

const runConstantsParity = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  // Write bare, then re-emit carrying the id — the ON CONFLICT union
  // keeps it only if the write-side IN-list tracks the shared
  // constants; a literal stale list would silently drop a new id.
  FINDING_ENGINE_IDS.forEach((engine) => {
    const id = `engine-${engine}`;
    store.recordGroup("scan-1", completedGroup({ findings: [finding({ id })] }));
    store.recordGroup("scan-1", completedGroup({ findings: [finding({ id, engines: [engine] })] }));
    expect(store.findings("scan-1").find((f) => f.id === id)?.engines).toEqual([engine]);
  });
  FINDING_RULE_IDS.forEach((ruleId) => {
    const id = `rule-${ruleId}`;
    store.recordGroup("scan-1", completedGroup({ findings: [finding({ id })] }));
    store.recordGroup("scan-1", completedGroup({ findings: [finding({ id, ruleId })] }));
    expect(store.findings("scan-1").find((f) => f.id === id)?.ruleId).toBe(ruleId);
  });
};

const constantsParityTest = (): void => {
  it(
    "keeps every shared engine/rule id through conflict-merge (constants parity)",
    runConstantsParity,
  );
};

const runUnknownScan = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  expect(() => {
    store.recordGroup("ghost", completedGroup());
  }).toThrow(/unknown scan/);
};

const unknownScanTest = (): void => {
  it("throws on an unknown scan id", runUnknownScan);
};

const recheckCoreTests = (): void => {
  engineRecheckTest();
  cleanRecheckTest();
  staleErrorClearedTest();
  errorOverFlaggedTest();
  mergedStreamsTest();
};

const recheckEdgeTests = (): void => {
  contentChangeTest();
  revealTest();
  constantsParityTest();
  unknownScanTest();
};

describe("recordGroup", () => {
  recheckCoreTests();
  recheckEdgeTests();
});

it("retains a legacy OSS error when the first retry is interrupted", () => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["oss"] }));
  store.recordGroup(
    "scan-1",
    completedGroup({ perStream: [["oss", "error"]], errorCode: "oss-boom", resumeKeys: [] }),
  );
  const before = store.files("scan-1");
  expect(before[0]?.ossStates).toBeUndefined();
  const runId = store.openStreamRun("scan-1", "oss", "oss@1", "cfg-1");
  const group = completedGroup({ perStream: [["oss", "skipped"]], resumeKeys: [] });
  store.recordGroup("scan-1", { ...group, interruptedStreams: ["oss"] }, { runId });
  store.finishScanRun(runId, { status: "stopped-manual" });
  expect(store.files("scan-1")).toEqual(before);
});

const storeWithErrors = () => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput({ streams: ["oss", "pi"] }));
  store.recordGroup(
    "scan-1",
    completedGroup({
      perStream: [
        ["oss", "error"],
        ["pi", "error"],
      ],
      piStatus: "error",
      piReason: "pi-error",
      errorCode: "prior-error",
      resumeKeys: [],
    }),
  );
  return store;
};

it("keeps an interrupted error but records a routine skip in the same group", () => {
  const store = storeWithErrors();
  const group = completedGroup({
    perStream: [
      ["oss", "skipped"],
      ["pi", "skipped"],
    ],
    piStatus: "technical-skip",
    piReason: "detector-skip",
    resumeKeys: [],
  });
  const stopped = { ...group, interruptedStreams: ["oss"] as const };
  store.recordGroup("scan-1", stopped);
  const row = store.files("scan-1")[0];
  expect(row?.streams.get("oss")).toBe("error");
  expect(row?.streams.get("pi")).toBe("skipped");
  expect(row?.piStatus).toBe("technical-skip");
  expect(row?.verdict).toBe("error");
});

it("keeps an interrupted technical Pi error independently of a routine OSS skip", () => {
  const store = storeWithErrors();
  const group = completedGroup({
    perStream: [["oss", "skipped"]],
    piStatus: "technical-skip",
    piReason: "scan-stopped",
    resumeKeys: [],
  });
  const stopped = { ...group, interruptedStreams: ["pi"] as const };
  store.recordGroup("scan-1", stopped);
  const row = store.files("scan-1")[0];
  expect(row?.streams.get("oss")).toBe("skipped");
  expect(row?.streams.get("pi")).toBe("error");
  expect(row?.piStatus).toBe("error");
  expect(row?.verdict).toBe("error");
});
