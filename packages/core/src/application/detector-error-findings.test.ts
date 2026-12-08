// A detector error may carry findings (spec scan-orchestration): they are
// masked and reported like any other, but the file is not "checked".

import { describe, expect, it } from "vitest";

import type { Detector, DetectorResult, RawFindingInput } from "../index.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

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

const harness = (result: DetectorResult | (() => DetectorResult)) => {
  const calls: string[] = [];
  const cache = new Map<string, unknown>();
  const detector: Detector = {
    id: "oss",
    version: "oss@test",
    scan: ({ item }) => {
      calls.push(item.path);
      return Promise.resolve(typeof result === "function" ? result() : result);
    },
  };
  const deps: ScanDeps = {
    detectors: [detector],
    discovery: {
      list: () =>
        Promise.resolve([
          { path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 },
        ]),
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
    cache: {
      get: () => undefined,
      set: (key, value) => {
        cache.set(key, value);
      },
      flush: () => Promise.resolve(),
    },
    now: () => 0,
    monotonicNow: () => 0,
  };
  return { deps, calls, cache };
};

describe("detector error with findings", () => {
  it("reports masked findings on an error verdict and caches nothing", async () => {
    const { deps, calls, cache } = harness(failingWith([FINDING]));
    const out = await runScan(CONFIG, deps);

    expect(out.findings).toHaveLength(1);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "oss-fio-timeout",
      findingIds: [out.findings[0]?.id],
    });
    expect(out.coverage.oss).toMatchObject({ checked: 0, errors: 1 });
    expect(JSON.stringify(out)).not.toContain(VALUE);
    expect(cache.size).toBe(0);

    await runScan(CONFIG, deps);
    expect(calls).toEqual(["a.ts", "a.ts"]);
  });

  it("keeps the findings when a retry of the file fails without them", async () => {
    const results: DetectorResult[] = [
      failingWith([FINDING]),
      { status: "error", code: "oss-fio-worker" },
    ];
    const { deps } = harness(
      () => results.shift() ?? { status: "error", code: "oss-fio-worker" },
    );
    const out = await runScan(CONFIG, {
      ...deps,
      streamRetry: { maxAttempts: 1 },
    });

    expect(results).toHaveLength(0);
    expect(out.findings).toHaveLength(1);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "oss-fio-worker",
    });
  });

  it("a stopped retry keeps the failure and the findings of the first attempt", async () => {
    const results: DetectorResult[] = [
      failingWith([FINDING]),
      { status: "skipped", reason: "oss-scan-aborted" },
    ];
    const { deps } = harness(
      () =>
        results.shift() ?? { status: "skipped", reason: "oss-scan-aborted" },
    );
    const out = await runScan(CONFIG, {
      ...deps,
      streamRetry: { maxAttempts: 1 },
    });

    expect(results).toHaveLength(0);
    expect(out.findings).toHaveLength(1);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "oss-fio-timeout",
    });
    expect(out.diagnostics.map((entry) => entry.code)).toEqual([
      "oss-fio-timeout",
    ]);
    expect(out.coverage.oss).toMatchObject({ errors: 1, skipped: 0 });
  });

  it("a successful retry replaces the findings of the failed attempt", async () => {
    const results: DetectorResult[] = [
      failingWith([FINDING]),
      { status: "ok", findings: [] },
    ];
    const { deps } = harness(
      () => results.shift() ?? { status: "ok", findings: [] },
    );
    const out = await runScan(CONFIG, {
      ...deps,
      streamRetry: { maxAttempts: 1 },
    });

    expect(out.findings).toHaveLength(0);
    expect(out.files[0]).toMatchObject({ verdict: "clean" });
  });

  it("keeps the findings of a call that a stop left unfinished", async () => {
    const controller = new AbortController();
    const { deps, cache } = harness(() => {
      controller.abort();
      return failingWith([FINDING]);
    });
    const out = await runScan(CONFIG, { ...deps, signal: controller.signal });

    expect(out.status).toBe("stopped-manual");
    expect(out.findings).toHaveLength(1);
    expect(out.coverage.oss).toMatchObject({ skipped: 1, errors: 0 });
    expect(out.diagnostics).toEqual([]);
    expect(cache.size).toBe(0);
  });

  it("drops an invalid finding without losing the failure code", async () => {
    const broken = { ...FINDING, excerpt: 1 } as unknown as RawFindingInput;
    const { deps, cache } = harness(failingWith([FINDING, broken]));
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
    expect(cache.size).toBe(0);
  });
});
