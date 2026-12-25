import type { Finding, GroupCompleted } from "@codescan/core";
import { pathSetFingerprint } from "@codescan/core";
import { describe, expect, it } from "vitest";

import type { HistoryStore, StoredResultFingerprint } from "../history-store.js";
import {
  completedGroup,
  dbPathIn,
  finding,
  openStore,
  registerCleanup,
  scanInput,
  tempDir,
} from "./open-history.fixture.js";

const byText = (a: string, b: string): number => a.localeCompare(b);

registerCleanup();

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);

const recordWithRun = (store: HistoryStore, group: GroupCompleted, runId: number): void => {
  store.recordGroup("scan-1", group, { runId });
};

interface ExpectedResultKeys {
  readonly streamKey: string;
  readonly fp: StoredResultFingerprint;
  readonly expected: readonly string[];
}

const expectResultKeys = (store: HistoryStore, input: ExpectedResultKeys): void => {
  expect(
    [...store.storedResultsForStream("scan-1", input.streamKey, input.fp).keys()].sort((a, b) =>
      a.localeCompare(b),
    ),
  ).toEqual([...input.expected].sort(byText));
};

const pathKey = (sha: string, paths: readonly string[]): string =>
  `${sha}|paths:${pathSetFingerprint(paths)}|oss`;

interface PathSetScenario {
  readonly store: HistoryStore;
  readonly runId: number;
  readonly sha: string;
  readonly pathsA: readonly string[];
  readonly pathsB: readonly string[];
  readonly fp: StoredResultFingerprint;
}

const recordPathSetInitial = (scenario: PathSetScenario): void => {
  const { store, runId, sha, pathsA, fp } = scenario;
  recordWithRun(
    store,
    completedGroup({
      sha256: sha,
      paths: pathsA,
      findings: [finding({ paths: pathsA })],
      perStream: [
        ["oss", "checked"],
        ["pi", "checked"],
      ],
      resumeKeys: [pathKey(sha, pathsA), `${sha}|pi`],
    }),
    runId,
  );
  expectResultKeys(store, {
    streamKey: "oss",
    fp,
    expected: [pathKey(sha, pathsA)],
  });
};

const recordPathSetChanged = (scenario: PathSetScenario): void => {
  const { store, runId, sha, pathsB, fp } = scenario;
  recordWithRun(
    store,
    completedGroup({
      sha256: sha,
      paths: pathsB,
      findings: [],
      resumeKeys: [pathKey(sha, pathsB)],
    }),
    runId,
  );
  expectResultKeys(store, {
    streamKey: "oss",
    fp,
    expected: [pathKey(sha, pathsB)],
  });
  expect(store.completedKeys("scan-1")).toEqual(new Set([pathKey(sha, pathsB), `${sha}|pi`]));
  expect(
    store.storedResultsForStream("scan-1", "oss", fp).get(pathKey(sha, pathsB))?.findings,
  ).toEqual([]);
};

const recordPathSetRestoreA = (scenario: PathSetScenario): void => {
  const { store, runId, sha, pathsA, fp } = scenario;
  const keyA = pathKey(sha, pathsA);
  recordWithRun(
    store,
    completedGroup({
      sha256: sha,
      paths: pathsA,
      findings: [finding({ paths: pathsA })],
      resumeKeys: [keyA],
    }),
    runId,
  );
  const restored = store.storedResultsForStream("scan-1", "oss", fp);
  expect([...restored.keys()]).toEqual([keyA]);
  expect(restored.get(keyA)?.findings).toEqual([finding({ paths: pathsA })]);
  expect(store.completedKeys("scan-1")).toContain(`${sha}|pi`);
};

const recordPathSetLegacy = (scenario: PathSetScenario): void => {
  const { store, runId, sha, pathsA, fp } = scenario;
  const legacyKey = `${sha}|oss`;
  recordWithRun(
    store,
    completedGroup({
      sha256: sha,
      paths: pathsA,
      findings: [finding({ paths: pathsA })],
      resumeKeys: [legacyKey],
    }),
    runId,
  );
  expectResultKeys(store, { streamKey: "oss", fp, expected: [legacyKey] });
};

const recordPathSetFinalA = (scenario: PathSetScenario): void => {
  const { store, runId, sha, pathsA, fp } = scenario;
  const keyA = pathKey(sha, pathsA);
  recordWithRun(
    store,
    completedGroup({
      sha256: sha,
      paths: pathsA,
      findings: [finding({ paths: pathsA })],
      resumeKeys: [keyA],
    }),
    runId,
  );
  expectResultKeys(store, { streamKey: "oss", fp, expected: [keyA] });
  expect(store.completedKeys("scan-1")).toContain(`${sha}|pi`);
};

const runPathSetSwitch = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const runId = store.openScan(scanInput());
  const sha = "e".repeat(64);
  const scenario: PathSetScenario = {
    store,
    runId,
    sha,
    pathsA: ["package-lock.json"],
    pathsB: ["package-lock.json", "zeta.json"],
    fp: { inputFp: "cfg-1" },
  };
  recordPathSetInitial(scenario);
  recordPathSetChanged(scenario);
  recordPathSetRestoreA(scenario);
  recordPathSetLegacy(scenario);
  recordPathSetFinalA(scenario);
};

const pathSetSwitchTest = (): void => {
  it("replaces path-dependent resume evidence across A-B-A path sets", runPathSetSwitch);
};

interface BaseRetryFingerprint {
  readonly inputFp: string;
  readonly detectorFp: string;
  readonly baseInputFp: string;
}

const recordBaseAndRetry = (store: HistoryStore): BaseRetryFingerprint => {
  const base = store.openScan(scanInput());
  recordWithRun(
    store,
    completedGroup({
      sha256: SHA_A,
      findings: [],
      resumeKeys: [`${SHA_A}|oss`],
    }),
    base,
  );
  store.finishScan("scan-1", "completed", {}, 5000);
  const retry = store.openStreamRun("scan-1", "oss", "oss@1", "stream-fp");
  recordWithRun(
    store,
    completedGroup({
      sha256: SHA_B,
      findings: [],
      resumeKeys: [`${SHA_B}|oss`],
    }),
    retry,
  );
  store.finishScanRun(retry, { status: "completed" });
  return {
    inputFp: "stream-fp",
    detectorFp: "oss@1",
    baseInputFp: "cfg-1",
  };
};

const runBaseRetry = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const fp = recordBaseAndRetry(store);
  expectResultKeys(store, {
    streamKey: "oss",
    fp,
    expected: [`${SHA_A}|oss`, `${SHA_B}|oss`],
  });
  expect(
    store.storedResultsForStream("scan-1", "oss", {
      inputFp: fp.inputFp,
      detectorFp: fp.detectorFp,
    }).size,
  ).toBe(0);
  expect(
    store.storedResultsForStream("scan-1", "oss", {
      ...fp,
      baseInputFp: "wrong-base",
    }).size,
  ).toBe(0);
  store.openStreamRun("scan-1", "oss", "oss@1", "changed-stream-fp");
  expect(store.storedResultsForStream("scan-1", "oss", fp).size).toBe(0);
};

const baseRetryTest = (): void => {
  it(
    "restores a verified base scan and subset retry while retaining exact provenance guards",
    runBaseRetry,
  );
};

const runShaEvidence = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const runId = store.openScan(scanInput());
  recordWithRun(
    store,
    completedGroup({
      sha256: SHA_A,
      findings: [finding({ engines: ["fio"] })],
      resumeKeys: [`${SHA_A}|oss`],
    }),
    runId,
  );
  recordWithRun(
    store,
    completedGroup({
      paths: ["clean.ts"],
      sha256: SHA_B,
      findings: [],
      resumeKeys: [`${SHA_B}|oss`],
    }),
    runId,
  );

  const results = store.storedResultsForStream("scan-1", "oss", {
    inputFp: "cfg-1",
  });
  expect([...results.keys()].sort(byText)).toEqual([`${SHA_A}|oss`, `${SHA_B}|oss`]);
  // The stored findings come back rehydrated — the run reports them.
  expect(results.get(`${SHA_A}|oss`)?.findings).toEqual([finding({ engines: ["fio"] })]);
  // findings:[] is a checked-and-clean proof — present in the map.
  expect(results.get(`${SHA_B}|oss`)?.findings).toEqual([]);
};

const shaEvidenceTest = (): void => {
  it(
    "restores findings per <sha>|<streamKey> — stored [] is evidence, missing keys stay absent",
    runShaEvidence,
  );
};

const recordScopedFirstGroup = (store: HistoryStore, runId: number): void => {
  recordWithRun(
    store,
    completedGroup({
      sha256: SHA_A,
      findings: [
        finding({ id: "fio-1", engines: ["fio"] }),
        finding({ id: "mixed-1", engines: ["fio", "gitleaks"] }),
        finding({ id: "other-tool-1", engines: ["gitleaks"] }),
        finding({ id: "pi-1", detectors: ["pi"], paths: ["src/a.ts"] }),
      ],
      resumeKeys: [`${SHA_A}|oss:fio`, `${SHA_A}|pi`],
    }),
    runId,
  );
};

const recordScopedOtherGroups = (store: HistoryStore, runId: number): void => {
  recordWithRun(
    store,
    completedGroup({
      paths: ["gitleaks-only.ts"],
      sha256: SHA_B,
      findings: [finding({ id: "gitleaks-only", engines: ["gitleaks"] })],
      resumeKeys: [`${SHA_B}|oss:fio`],
    }),
    runId,
  );
  recordWithRun(
    store,
    completedGroup({
      paths: ["clean.ts"],
      sha256: SHA_C,
      findings: [],
      resumeKeys: [`${SHA_C}|oss:fio`],
    }),
    runId,
  );
};

const recordScopedFindings = (store: HistoryStore, runId: number): void => {
  recordScopedFirstGroup(store, runId);
  recordScopedOtherGroups(store, runId);
};

const expectScopedFindings = (store: HistoryStore): void => {
  const fio = store.storedResultsForStream("scan-1", "oss:fio", {
    inputFp: "cfg-1",
  });
  expect(fio.get(`${SHA_A}|oss:fio`)?.findings.map((f: Finding) => f.id)).toEqual([
    "fio-1",
    "mixed-1",
  ]);
  // A known finding from another engine is filtered; it does not make
  // the fio result ambiguous or turn the key into a miss.
  expect(fio.get(`${SHA_B}|oss:fio`)).toEqual({ findings: [] });
  // An explicitly completed subset with no findings is clean evidence.
  expect(fio.get(`${SHA_C}|oss:fio`)).toEqual({ findings: [] });
  const pi = store.storedResultsForStream("scan-1", "pi", {
    inputFp: "cfg-1",
  });
  expect(pi.get(`${SHA_A}|pi`)?.findings.map((f: Finding) => f.id)).toEqual(["pi-1"]);
  // A fingerprint mismatch yields nothing.
  expect(store.storedResultsForStream("scan-1", "oss:fio", { inputFp: "other" }).size).toBe(0);
};

const runScopedFindings = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const runId = store.openScan(scanInput());
  recordScopedFindings(store, runId);
  expectScopedFindings(store);
};

const scopedFindingsTest = (): void => {
  it(
    "scopes findings to the producing stream — an oss subset only claims its engines",
    runScopedFindings,
  );
};

const ENGINE_VARIANTS = [
  ["missing engine attribution", undefined],
  ["empty engine attribution", []],
] as const;

const runUnattributedEngine = (_label: string, engines: Finding["engines"] | undefined): void => {
  const store = openStore(dbPathIn(tempDir()));
  const runId = store.openScan(scanInput());
  const unattributed = finding({
    id: "unattributed-engine",
    ...(engines === undefined ? {} : { engines }),
  });
  recordWithRun(
    store,
    completedGroup({
      sha256: SHA_A,
      findings: [unattributed],
      resumeKeys: [`${SHA_A}|oss:fio`],
    }),
    runId,
  );

  const results = store.storedResultsForStream("scan-1", "oss:fio", {
    inputFp: "cfg-1",
  });
  expect(results.has(`${SHA_A}|oss:fio`)).toBe(false);
};

const unattributedEngineTest = (): void => {
  it.each(ENGINE_VARIANTS)(
    "withholds an OSS subset key when a finding has %s",
    runUnattributedEngine,
  );
};

interface FingerprintRun {
  readonly detectorFp: string;
  readonly findings: readonly Finding[];
}

const recordFingerprintRun = (store: HistoryStore, input: FingerprintRun): void => {
  const runId = store.openStreamRun("scan-1", "oss", input.detectorFp, "cfg-1");
  recordWithRun(
    store,
    completedGroup({
      sha256: SHA_A,
      findings: input.findings,
      resumeKeys: [`${SHA_A}|oss`],
    }),
    runId,
  );
  store.finishScanRun(runId, { status: "completed" });
};

const runChangedFingerprints = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  store.openScan(scanInput());
  recordFingerprintRun(store, {
    detectorFp: "oss@1",
    findings: [finding({ id: "old-result" })],
  });
  recordFingerprintRun(store, { detectorFp: "oss@2", findings: [] });

  const results = store.storedResultsForStream("scan-1", "oss", {
    inputFp: "cfg-1",
    detectorFp: "oss@2",
  });
  expect(results.has(`${SHA_A}|oss`)).toBe(false);
};

const changedFingerprintsTest = (): void => {
  it(
    "withholds results whose same key was written under changed detector fingerprints",
    runChangedFingerprints,
  );
};

const runPathOnlyPseudoGroup = (): void => {
  const store = openStore(dbPathIn(tempDir()));
  const runId = store.openScan(scanInput());
  recordWithRun(
    store,
    completedGroup({
      paths: ["big.bin"],
      sha256: "",
      skippedReason: "size",
      findings: [finding({ paths: ["big.bin"] })],
      resumeKeys: ["path:big.bin|oss"],
    }),
    runId,
  );

  const results = store.storedResultsForStream("scan-1", "oss", {
    inputFp: "cfg-1",
  });
  expect(results.has("path:big.bin|oss")).toBe(false);
};

const pathOnlyPseudoGroupTest = (): void => {
  it(
    "does not restore path-only pseudo-group results without a content fence",
    runPathOnlyPseudoGroup,
  );
};

const storedResultTests = (): void => {
  pathSetSwitchTest();
  baseRetryTest();
  shaEvidenceTest();
  scopedFindingsTest();
  unattributedEngineTest();
};

const storedResultGuardTests = (): void => {
  changedFingerprintsTest();
  pathOnlyPseudoGroupTest();
};

describe("storedResultsForStream", () => {
  storedResultTests();
  storedResultGuardTests();
});
