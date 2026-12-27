import { describe, expect, it } from "vitest";

import type { Detector, DetectorResult } from "../ports/detector.port.js";
import {
  BASE_CONFIG,
  createCollector,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
} from "../scan-orchestrator/scan-orchestrator.fixture.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../shared/state-cell.js";

const files = new Map(
  Array.from({ length: 8 }, (_, index) => {
    const path = `f${String(index)}.ts`;
    return [path, { text: path }] as const;
  }),
);

const failure = (code: string): DetectorResult => ({ status: "error", code });

const service = (code: string, batches: ReturnType<typeof createCollector<number>>) => {
  const active = createStateCell(0);
  const peak = createStateCell(0);
  const scan = detectorStub("agw", async ({ item }) => {
    active.set(active.get() + 1);
    peak.set(Math.max(active.get(), peak.get()));
    await Promise.resolve();
    active.set(active.get() - 1);
    if (code === "agw-server-error" && item.path === "f3.ts") return failure(code);
    return okResult(item.path === "f6.ts" ? [rawFinding("personal-data", 1, "agw@test")] : []);
  });
  const detector: Detector = {
    ...scan,
    batching: {
      maxMembers: 8,
      maxItemBytes: 100,
      maxBatchBytes: 100,
      scanBatch: (inputs) => {
        batches.add(inputs.length);
        const failed =
          code === "agw-deadline"
            ? inputs.map(({ item }) => item.text).join("").length > 10
            : inputs.some(({ item }) => item.path === "f3.ts");
        return Promise.resolve(inputs.map(() => (failed ? failure(code) : okResult([]))));
      },
    },
  };
  return { detector, peak };
};

describe("retry isolation", () => {
  it.each(["agw-server-error", "agw-deadline"])("recovers neighbors after %s", async (code) => {
    const batches = createCollector<number>();
    const { detector, peak } = service(code, batches);
    const result = await runScan(
      { ...BASE_CONFIG, streams: ["agw"], concurrency: { ...BASE_CONFIG.concurrency, agw: 2 } },
      { ...depsFor(files, [detector]), streamRetry: { maxAttempts: 2 } },
    );
    const errors = code === "agw-server-error" ? ["f3.ts"] : [];
    expect(result.coverage.agw).toEqual({
      checked: 8 - errors.length,
      errors: errors.length,
      skipped: 0,
    });
    expect(
      result.files.filter((file) => file.verdict === "error").map((file) => file.path),
    ).toEqual(errors);
    expect(result.findings.map((finding) => finding.paths)).toEqual([["f6.ts"]]);
    expect(batches.items()).toEqual([8, 8]);
    expect(peak.get()).toBe(2);
  });
});

const retryProbe = (limit: number) => {
  const retrying = createStateCell(false);
  const time = createStateCell(0);
  const reads = createCollector<string>();
  const calls = createCollector<string>();
  const detector = detectorStub("oss", ({ item }) => {
    if (!retrying.get()) return failure("flaky");
    calls.add(item.path);
    if (calls.items().length === limit) time.set(100);
    return okResult([]);
  });
  const deps = depsFor(files, [detector]);
  return { deps, calls, reads, retrying, time };
};

const retryConfig = (limit: number) => ({
  ...BASE_CONFIG,
  streams: ["oss"] as const,
  concurrency: { ...BASE_CONFIG.concurrency, oss: limit, files: 8 },
});

const stoppedRetry = async (limit: number) => {
  const { deps, calls, reads, retrying, time } = retryProbe(limit);
  const result = await runScan(retryConfig(limit), {
    ...deps,
    fileSource: {
      read: (entry, options) => {
        if (retrying.get()) reads.add(entry.path);
        return deps.fileSource.read(entry, options);
      },
    },
    streamRetry: {
      maxAttempts: 1,
      onRetryAttempt: () => {
        retrying.set(true);
      },
    },
    now: () => time.get(),
    deadline: { at: 100, graceMs: 50 },
    setTimer: (fn, ms) => {
      if (ms === 2000) fn();
      return () => undefined;
    },
  });
  return { result, reads, calls };
};

describe("retry stop", () => {
  it("admits two groups per slot and stops re-reading after the deadline", async () => {
    const { reads } = await stoppedRetry(1);
    expect(reads.items()).toHaveLength(2);
  });

  it("counts in-flight answers during grace without starting queued calls", async () => {
    const { result, calls } = await stoppedRetry(4);
    expect(calls.items()).toHaveLength(4);
    expect(result.coverage.oss.checked).toBe(4);
    expect(result.status).toBe("stopped-deadline");
  });
});

it("isolates one bad file out of eight when only one retry is allowed", async () => {
  const batches = createCollector<number>();
  const { detector, peak } = service("agw-server-error", batches);
  const result = await runScan(
    { ...BASE_CONFIG, streams: ["agw"], concurrency: { ...BASE_CONFIG.concurrency, agw: 2 } },
    { ...depsFor(files, [detector]), streamRetry: { maxAttempts: 1 } },
  );
  expect(result.coverage.agw).toEqual({ checked: 7, errors: 1, skipped: 0 });
  expect(result.files.filter((file) => file.verdict === "error").map((file) => file.path)).toEqual([
    "f3.ts",
  ]);
  expect(result.findings.map((finding) => finding.paths)).toEqual([["f6.ts"]]);
  expect(batches.items()).toEqual([8]);
  expect(peak.get()).toBe(2);
});
