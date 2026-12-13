import type { Finding } from "@codescan/core";
import { pathSetFingerprint } from "@codescan/core";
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

describe("storedResultsForStream", () => {
  it("replaces path-dependent resume evidence across A-B-A path sets", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    const sha = "e".repeat(64);
    const pathsA = ["package-lock.json"];
    const pathsB = ["package-lock.json", "zeta.json"];
    const keyFor = (paths: readonly string[]) =>
      `${sha}|paths:${pathSetFingerprint(paths)}|oss`;
    const fp = { inputFp: "cfg-1" };

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        perStream: [
          ["oss", "checked"],
          ["pi", "checked"],
        ],
        resumeKeys: [keyFor(pathsA), `${sha}|pi`],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([keyFor(pathsA)]);

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsB,
        findings: [],
        resumeKeys: [keyFor(pathsB)],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([keyFor(pathsB)]);
    expect(store.completedKeys("scan-1")).toEqual(
      new Set([keyFor(pathsB), `${sha}|pi`]),
    );
    expect(
      store.storedResultsForStream("scan-1", "oss", fp).get(keyFor(pathsB))
        ?.findings,
    ).toEqual([]);

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        resumeKeys: [keyFor(pathsA)],
      }),
      { runId },
    );
    const restored = store.storedResultsForStream("scan-1", "oss", fp);
    expect([...restored.keys()]).toEqual([keyFor(pathsA)]);
    expect(restored.get(keyFor(pathsA))?.findings).toEqual([
      finding({ paths: pathsA }),
    ]);
    expect(store.completedKeys("scan-1")).toContain(`${sha}|pi`);

    const legacyKey = `${sha}|oss`;
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        resumeKeys: [legacyKey],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([legacyKey]);

    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: sha,
        paths: pathsA,
        findings: [finding({ paths: pathsA })],
        resumeKeys: [keyFor(pathsA)],
      }),
      { runId },
    );
    expect([
      ...store.storedResultsForStream("scan-1", "oss", fp).keys(),
    ]).toEqual([keyFor(pathsA)]);
    expect(store.completedKeys("scan-1")).toContain(`${sha}|pi`);
  });

  it("restores a verified base scan and subset retry while retaining exact provenance guards", () => {
    const store = openStore(dbPathIn(tempDir()));
    const base = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "a".repeat(64),
        findings: [],
        resumeKeys: [`${"a".repeat(64)}|oss`],
      }),
      { runId: base },
    );
    store.finishScan("scan-1", "completed", {}, 5000);
    const retry = store.openStreamRun("scan-1", "oss", "oss@1", "stream-fp");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: "b".repeat(64),
        findings: [],
        resumeKeys: [`${"b".repeat(64)}|oss`],
      }),
      { runId: retry },
    );
    store.finishScanRun(retry, { status: "completed" });
    const fp = {
      inputFp: "stream-fp",
      detectorFp: "oss@1",
      baseInputFp: "cfg-1",
    };
    expect(
      [...store.storedResultsForStream("scan-1", "oss", fp).keys()].sort(),
    ).toEqual([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]);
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
  });

  const SHA_A = "a".repeat(64);
  const SHA_B = "b".repeat(64);
  const SHA_C = "c".repeat(64);

  it("restores findings per <sha>|<streamKey> — stored [] is evidence, missing keys stay absent", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [finding({ engines: ["fio"] })],
        resumeKeys: [`${SHA_A}|oss`],
      }),
      { runId },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["clean.ts"],
        sha256: SHA_B,
        findings: [],
        resumeKeys: [`${SHA_B}|oss`],
      }),
      { runId },
    );

    const results = store.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
    });
    expect([...results.keys()].sort()).toEqual([
      `${SHA_A}|oss`,
      `${SHA_B}|oss`,
    ]);
    // The stored findings come back rehydrated — the run reports them.
    expect(results.get(`${SHA_A}|oss`)?.findings).toEqual([
      finding({ engines: ["fio"] }),
    ]);
    // findings:[] is a checked-and-clean proof — present in the map.
    expect(results.get(`${SHA_B}|oss`)?.findings).toEqual([]);
  });

  it("scopes findings to the producing stream — an oss subset only claims its engines", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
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
      { runId },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["gitleaks-only.ts"],
        sha256: SHA_B,
        findings: [finding({ id: "gitleaks-only", engines: ["gitleaks"] })],
        resumeKeys: [`${SHA_B}|oss:fio`],
      }),
      { runId },
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["clean.ts"],
        sha256: SHA_C,
        findings: [],
        resumeKeys: [`${SHA_C}|oss:fio`],
      }),
      { runId },
    );

    const fio = store.storedResultsForStream("scan-1", "oss:fio", {
      inputFp: "cfg-1",
    });
    expect(
      fio.get(`${SHA_A}|oss:fio`)?.findings.map((f: Finding) => f.id),
    ).toEqual(["fio-1", "mixed-1"]);
    // A known finding from another engine is filtered; it does not make
    // the fio result ambiguous or turn the key into a miss.
    expect(fio.get(`${SHA_B}|oss:fio`)).toEqual({ findings: [] });
    // An explicitly completed subset with no findings is clean evidence.
    expect(fio.get(`${SHA_C}|oss:fio`)).toEqual({ findings: [] });
    const pi = store.storedResultsForStream("scan-1", "pi", {
      inputFp: "cfg-1",
    });
    expect(pi.get(`${SHA_A}|pi`)?.findings.map((f: Finding) => f.id)).toEqual([
      "pi-1",
    ]);
    // A fingerprint mismatch yields nothing.
    expect(
      store.storedResultsForStream("scan-1", "oss:fio", { inputFp: "other" })
        .size,
    ).toBe(0);
  });

  it.each([
    ["missing engine attribution", undefined],
    ["empty engine attribution", []],
  ])("withholds an OSS subset key when a finding has %s", (_label, engines) => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    const unattributed = finding({
      id: "unattributed-engine",
      ...(engines === undefined ? {} : { engines }),
    });
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [unattributed],
        resumeKeys: [`${SHA_A}|oss:fio`],
      }),
      { runId },
    );

    const results = store.storedResultsForStream("scan-1", "oss:fio", {
      inputFp: "cfg-1",
    });
    expect(results.has(`${SHA_A}|oss:fio`)).toBe(false);
  });

  it("withholds results whose same key was written under changed detector fingerprints", () => {
    const store = openStore(dbPathIn(tempDir()));
    store.openScan(scanInput());
    const firstRun = store.openStreamRun("scan-1", "oss", "oss@1", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [finding({ id: "old-result" })],
        resumeKeys: [`${SHA_A}|oss`],
      }),
      { runId: firstRun },
    );
    store.finishScanRun(firstRun, { status: "completed" });
    const secondRun = store.openStreamRun("scan-1", "oss", "oss@2", "cfg-1");
    store.recordGroup(
      "scan-1",
      completedGroup({
        sha256: SHA_A,
        findings: [],
        resumeKeys: [`${SHA_A}|oss`],
      }),
      { runId: secondRun },
    );
    store.finishScanRun(secondRun, { status: "completed" });

    const results = store.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
      detectorFp: "oss@2",
    });
    expect(results.has(`${SHA_A}|oss`)).toBe(false);
  });

  it("does not restore path-only pseudo-group results without a content fence", () => {
    const store = openStore(dbPathIn(tempDir()));
    const runId = store.openScan(scanInput());
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["big.bin"],
        sha256: "",
        skippedReason: "size",
        findings: [finding({ paths: ["big.bin"] })],
        resumeKeys: ["path:big.bin|oss"],
      }),
      { runId },
    );

    const results = store.storedResultsForStream("scan-1", "oss", {
      inputFp: "cfg-1",
    });
    expect(results.has("path:big.bin|oss")).toBe(false);
  });
});
