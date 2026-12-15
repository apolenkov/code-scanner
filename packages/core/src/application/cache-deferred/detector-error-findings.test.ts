// A detector error may carry findings (spec scan-orchestration): they are
// masked and reported like any other, but the file is not "checked".

import { describe, expect, it, vi } from "vitest";

import type { Detector, DetectorResult, RawFindingInput } from "../../index.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";

const VALUE = "synthetic-value-0123456789";

const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const FINDING: RawFindingInput = {
  kind: "credential-secret",
  excerpt: VALUE,
  span: { startLine: 1, endLine: 1 },
  confidence: "high",
  detectorVersion: "oss@test",
};

const failingWith = (findings: readonly RawFindingInput[]): DetectorResult => ({
  status: "error",
  code: "oss-fio-timeout",
  findings,
});

interface HarnessState {
  readonly calls: readonly string[];
  readonly cache: ReadonlyMap<string, unknown>;
}

const baseDeps = (
  detector: Detector,
  cache: {
    readonly get: () => undefined;
    readonly set: (key: string, value: unknown) => void;
    readonly flush: () => Promise<void>;
  },
): ScanDeps => ({
  detectors: [detector],
  discovery: {
    list: () => Promise.resolve([{ path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 }]),
  },
  fileSource: {
    read: () =>
      Promise.resolve({
        ok: true as const,
        item: {
          path: "a.ts",
          absPath: "/repo/a.ts",
          sha256: "a".repeat(64),
          sizeBytes: 1,
          text: "x",
        },
      }),
  },
  cache,
  now: () => 0,
  monotonicNow: () => 0,
});

const harness = (
  behavior: () => DetectorResult,
): { readonly deps: ScanDeps; readonly state: () => HarnessState } => {
  const cell = createStateCell<HarnessState>({ calls: [], cache: new Map() });
  const detector: Detector = {
    id: "oss",
    version: "oss@test",
    scan: ({ item }) => {
      const state = cell.get();
      cell.set({ ...state, calls: [...state.calls, item.path] });
      return Promise.resolve(behavior());
    },
  };
  const cache = {
    get: () => undefined,
    set: (key: string, value: unknown) => {
      const state = cell.get();
      cell.set({ ...state, cache: new Map([...state.cache, [key, value]]) });
    },
    flush: () => Promise.resolve(),
  };
  return { deps: baseDeps(detector, cache), state: () => cell.get() };
};

const maskedFindingsTest = async (): Promise<void> => {
  const { deps, state } = harness(() => failingWith([FINDING]));
  const out = await runScan(CONFIG, deps);
  expect(out.findings).toHaveLength(1);
  expect(out.files[0]).toMatchObject({
    verdict: "error",
    code: "oss-fio-timeout",
    findingIds: [out.findings[0]?.id],
  });
  expect(out.coverage.oss).toMatchObject({ checked: 0, errors: 1 });
  expect(JSON.stringify(out)).not.toContain(VALUE);
  expect(state().cache.size).toBe(0);
  await runScan(CONFIG, deps);
  expect(state().calls).toEqual(["a.ts", "a.ts"]);
};

describe("detector error with findings", () => {
  it("reports masked findings on an error verdict and caches nothing", maskedFindingsTest);
});

const retryFailureTest = async (): Promise<void> => {
  const behavior = vi
    .fn<() => DetectorResult>()
    .mockReturnValueOnce(failingWith([FINDING]))
    .mockReturnValue({ status: "error", code: "oss-fio-worker" });
  const { deps } = harness(behavior);
  const out = await runScan(CONFIG, { ...deps, streamRetry: { maxAttempts: 1 } });
  expect(behavior).toHaveBeenCalledTimes(2);
  expect(out.findings).toHaveLength(1);
  expect(out.files[0]).toMatchObject({
    verdict: "error",
    code: "oss-fio-worker",
  });
};

describe("detector error with findings (part 2)", () => {
  it("keeps the findings when a retry of the file fails without them", retryFailureTest);
});

const stoppedRetryTest = async (): Promise<void> => {
  const behavior = vi
    .fn<() => DetectorResult>()
    .mockReturnValueOnce(failingWith([FINDING]))
    .mockReturnValue({ status: "skipped", reason: "oss-scan-aborted" });
  const { deps } = harness(behavior);
  const out = await runScan(CONFIG, { ...deps, streamRetry: { maxAttempts: 1 } });
  expect(behavior).toHaveBeenCalledTimes(2);
  expect(out.findings).toHaveLength(1);
  expect(out.files[0]).toMatchObject({
    verdict: "error",
    code: "oss-fio-timeout",
  });
  expect(out.diagnostics.map((entry) => entry.code)).toEqual(["oss-fio-timeout"]);
  expect(out.coverage.oss).toMatchObject({ errors: 1, skipped: 0 });
};

describe("detector error with findings (part 3)", () => {
  it("a stopped retry keeps the failure and the findings of the first attempt", stoppedRetryTest);
});

const successfulRetryTest = async (): Promise<void> => {
  const behavior = vi
    .fn<() => DetectorResult>()
    .mockReturnValueOnce(failingWith([FINDING]))
    .mockReturnValue({ status: "ok", findings: [] });
  const { deps } = harness(behavior);
  const out = await runScan(CONFIG, { ...deps, streamRetry: { maxAttempts: 1 } });
  expect(out.findings).toHaveLength(0);
  expect(out.files[0]).toMatchObject({ verdict: "clean" });
};

describe("detector error with findings (part 4)", () => {
  it("a successful retry replaces the findings of the failed attempt", successfulRetryTest);
});

const stoppedCallTest = async (): Promise<void> => {
  const controller = new AbortController();
  const { deps, state } = harness(() => {
    controller.abort();
    return failingWith([FINDING]);
  });
  const out = await runScan(CONFIG, { ...deps, signal: controller.signal });
  expect(out.status).toBe("stopped-manual");
  expect(out.findings).toHaveLength(1);
  expect(out.coverage.oss).toMatchObject({ skipped: 1, errors: 0 });
  expect(out.diagnostics).toEqual([]);
  expect(state().cache.size).toBe(0);
};

describe("detector error with findings (part 5)", () => {
  it("keeps the findings of a call that a stop left unfinished", stoppedCallTest);
});

const invalidFindingTest = async (): Promise<void> => {
  const broken = { ...FINDING, excerpt: 1 } as unknown as RawFindingInput;
  const { deps, state } = harness(() => failingWith([FINDING, broken]));
  const out = await runScan(CONFIG, deps);
  expect(out.findings).toHaveLength(1);
  expect(out.files[0]).toMatchObject({
    verdict: "error",
    code: "oss-fio-timeout",
  });
  expect(out.diagnostics.map((entry) => entry.code)).toEqual([
    "oss-fio-timeout",
    "finding-invalid",
  ]);
  expect(state().cache.size).toBe(0);
};

describe("detector error with findings (part 6)", () => {
  it("drops an invalid finding without losing the failure code", invalidFindingTest);
});
