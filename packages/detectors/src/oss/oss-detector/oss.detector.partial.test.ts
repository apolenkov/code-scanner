// One engine of the oss stream fails: what the other one found still reaches
// the pipeline, next to the failure code (spec detector-oss-rules).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorResult } from "@codescan/core";
import { describe, expect, it, onTestFinished } from "vitest";

import type { FioPool } from "../corp-toml/fio-pool.js";
import type { OssExecFileFn } from "../gitleaks-tmp-sweep/gitleaks.adapter.js";
import type { OssDetectorOptions } from "./oss.detector.js";
import { createOssDetector } from "./oss.detector.js";

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-partial-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const reportingExec: OssExecFileFn = (_file, args) => {
  const path = args[args.indexOf("--report-path") + 1];
  if (path === undefined) throw new Error("no report path");
  writeFileSync(
    path,
    JSON.stringify([
      {
        RuleID: "corp-internal-domain",
        File: "repo/a.ts",
        StartLine: 1,
        EndLine: 1,
        Match: "https://api.northwind.example",
        Secret: "https://api.northwind.example",
      },
    ]),
  );
  return Promise.resolve({ stdout: "", stderr: "" });
};

const hangingPool: FioPool = {
  scan: (_text, signal) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }),
  close: () => Promise.resolve(),
};

const crashingPool: FioPool = {
  scan: () => Promise.reject(new Error("worker crashed")),
  close: () => Promise.resolve(),
};

const scanOne = async (overrides: Partial<OssDetectorOptions>): Promise<DetectorResult> => {
  const repoRoot = makeTmp();
  writeFileSync(join(repoRoot, "a.ts"), "tracked fixture\n");
  const detector = createOssDetector({
    repoRoot,
    trackedPaths: new Set(["a.ts"]),
    tmpDir: makeTmp(),
    exec: reportingExec,
    // Synthetic identity probe: the suite does not need a real binary.
    binaryDeps: {
      pathEnv: "/test-bin",
      stat: () => ({ isFile: () => true }),
      access: () => undefined,
      realpath: (path) => path,
      readFile: () => new Uint8Array([1]),
    },
    ...overrides,
  });
  const result = await detector.scan({
    item: {
      path: "a.ts",
      absPath: join(repoRoot, "a.ts"),
      sha256: "0".repeat(64),
      sizeBytes: 1,
      text: "Иван Смирнов",
    },
    signal: new AbortController().signal,
  });
  await detector.close();
  return result;
};

const createossdetector___one_engine_fails_t1 = (): void => {
  it.each([
    ["oss-fio-timeout", hangingPool],
    ["oss-fio-worker", crashingPool],
  ])("%s keeps the gitleaks findings of the file", async (code, pool) => {
    const result = await scanOne({
      workerCount: 1,
      fioTaskTimeoutMs: 30,
      createPool: () => pool,
    });
    expect(result).toMatchObject({
      status: "error",
      code,
      findings: [{ engine: "gitleaks", kind: "internal-domain" }],
    });
  });
};

const createossdetector___one_engine_fails_t2 = (): void => {
  it("a gitleaks failure keeps the name findings of the file", async () => {
    const result = await scanOne({
      workerCount: 0,
      exec: () => Promise.reject(new Error("exit 2")),
    });
    expect(result).toMatchObject({
      status: "error",
      code: "oss-gitleaks-exit",
      findings: [{ engine: "fio", kind: "person-name" }],
    });
  });
};

const createossdetector___one_engine_fails_t3 = (): void => {
  it("both engines failing yields the gitleaks code and no findings", async () => {
    const result = await scanOne({
      workerCount: 1,
      createPool: () => crashingPool,
      exec: () => Promise.reject(new Error("exit 2")),
    });
    expect(result).toEqual({ status: "error", code: "oss-gitleaks-exit" });
  });
};

describe("createOssDetector — one engine fails", () => {
  createossdetector___one_engine_fails_t1();
  createossdetector___one_engine_fails_t2();
  createossdetector___one_engine_fails_t3();
});
