// Post-pass retry at the runScan level: a detector failing K times with
// N allowed rounds succeeds when K < N (K pauses) and reports errors
// when K >= N (N pauses); skipped streams are never retried.

import { describe, expect, it, vi } from "vitest";

import type { Detector, DetectorResult } from "../ports/detector.port.js";
import { type Collector, createCollector } from "../scan-orchestrator/scan-orchestrator.fixture.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import type { StreamRetryAttempt } from "../scan-result/scan-types.js";
import { createStateCell } from "../shared/state-cell.js";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const itemOf = (path: string) => ({
  path,
  absPath: `/repo/${path}`,
  sha256: path,
  sizeBytes: 9,
  text: "safe text",
});

interface RetryHarness {
  readonly deps: ScanDeps;
  readonly calls: number;
  readonly pauses: readonly number[];
  readonly attempts: readonly StreamRetryAttempt[];
}

const flakyScan = (
  remaining: ReturnType<typeof createStateCell<number>>,
  calls: ReturnType<typeof createStateCell<number>>,
): (() => Promise<DetectorResult>) => {
  return () => {
    calls.set(calls.get() + 1);
    if (remaining.get() > 0) {
      remaining.set(remaining.get() - 1);
      return Promise.resolve({ status: "error", code: "flaky" });
    }
    return Promise.resolve({ status: "ok", findings: [] });
  };
};

interface RetryDepsRequest {
  readonly detectors: readonly Detector[];
  readonly maxAttempts: number;
  readonly pauses: Collector<number>;
  readonly attempts: Collector<StreamRetryAttempt>;
}

const NOOP_CACHE: ScanDeps["cache"] = {
  get: () => undefined,
  set: () => undefined,
  flush: () => Promise.resolve(),
};

const retryDeps = (request: RetryDepsRequest): ScanDeps => ({
  detectors: request.detectors,
  discovery: {
    list: () => Promise.resolve([{ path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 }]),
  },
  fileSource: {
    read: (e) => Promise.resolve({ ok: true, item: itemOf(e.path) } as const),
  },
  cache: NOOP_CACHE,
  now: () => 0,
  monotonicNow: () => 0,
  setTimer: (fn, ms) => {
    request.pauses.add(ms);
    fn();
    return () => undefined;
  },
  streamRetry: {
    maxAttempts: request.maxAttempts,
    onRetryAttempt: (attempt) => {
      request.attempts.add(attempt);
    },
  },
});

const detectorsFor = (flaky: Detector, streams: ScanConfig["streams"]): readonly Detector[] =>
  streams.length === 1
    ? [flaky]
    : [
        flaky,
        {
          id: "pi",
          version: "pi@test",
          scan: () => Promise.resolve({ status: "ok", findings: [] }),
        },
      ];

const flakyDeps = (
  failuresLeft: number,
  maxAttempts: number,
  streams: ScanConfig["streams"] = ["oss"],
): RetryHarness => {
  const remaining = createStateCell(failuresLeft);
  const calls = createStateCell(0);
  const pauses = createCollector<number>();
  const attempts = createCollector<StreamRetryAttempt>();
  const flaky: Detector = {
    id: "oss",
    version: "oss@test",
    scan: flakyScan(remaining, calls),
  };
  const detectors = detectorsFor(flaky, streams);
  return {
    deps: retryDeps({ detectors, maxAttempts, pauses, attempts }),
    get calls(): number {
      return calls.get();
    },
    get pauses(): readonly number[] {
      return pauses.items();
    },
    get attempts(): readonly StreamRetryAttempt[] {
      return attempts.items();
    },
  };
};

const withoutStreamRetry = (deps: ScanDeps): ScanDeps => {
  const { streamRetry, ...rest } = deps;
  return streamRetry === undefined ? deps : rest;
};

describe("stream retry", () => {
  it("reports a safe failure when the recovered result cannot be flushed", async () => {
    const harness = flakyDeps(1, 1);
    const flushes = createStateCell(0);
    await expect(
      runScan(BASE_CONFIG, {
        ...harness.deps,
        cache: {
          ...harness.deps.cache,
          flush: () => {
            flushes.set(flushes.get() + 1);
            return flushes.get() === 1
              ? Promise.resolve()
              : Promise.reject(new Error("synthetic-private-location"));
          },
        },
      }),
    ).rejects.toThrow("cache-flush-failed");
  });
});

describe("stream retry (part 2)", () => {
  it("recovers when failures run out before the rounds do", async () => {
    const harness = flakyDeps(1, 2);
    const outcome = await runScan(BASE_CONFIG, harness.deps);
    expect(outcome.status).toBe("completed");
    expect(outcome.coverage.oss).toEqual({
      checked: 1,
      skipped: 0,
      errors: 0,
    });
    expect(harness.calls).toBe(2);
    expect(harness.pauses).toEqual([2000]);
    expect(harness.attempts).toEqual([{ stream: "oss", attempt: 1, maxAttempts: 2 }]);
  });
});

describe("stream retry (part 3)", () => {
  it("reports errors after the rounds run out", async () => {
    const harness = flakyDeps(5, 2);
    const outcome = await runScan(BASE_CONFIG, harness.deps);
    expect(outcome.status).toBe("completed");
    expect(outcome.coverage.oss).toEqual({
      checked: 0,
      skipped: 0,
      errors: 1,
    });
    expect(harness.calls).toBe(3);
    expect(harness.pauses).toEqual([2000, 4000]);
    expect(harness.attempts).toEqual([
      { stream: "oss", attempt: 1, maxAttempts: 2 },
      { stream: "oss", attempt: 2, maxAttempts: 2 },
    ]);
  });
});

describe("stream retry (part 4)", () => {
  it("stays off without retry control", async () => {
    const harness = flakyDeps(1, 2);
    const outcome = await runScan(BASE_CONFIG, withoutStreamRetry(harness.deps));
    expect(outcome.coverage.oss.errors).toBe(1);
    expect(harness.calls).toBe(1);
    expect(harness.pauses).toEqual([]);
  });
});

interface RetryTimer {
  readonly id: number;
  readonly fn: () => void;
  readonly ms: number;
}

const cancelPauseTest = async (): Promise<void> => {
  const controller = new AbortController();
  const timers = createStateCell<readonly RetryTimer[]>([]);
  const cancelled = createStateCell<ReadonlySet<number>>(new Set());
  const harness = flakyDeps(5, 2);
  const deps: ScanDeps = {
    ...harness.deps,
    signal: controller.signal,
    setTimer: (fn, ms) => {
      const id = timers.get().length;
      timers.set([...timers.get(), { id, fn, ms }]);
      return () => {
        cancelled.set(new Set([...cancelled.get(), id]));
      };
    },
  };
  const outcomePromise = runScan(BASE_CONFIG, deps);
  await vi.waitFor(() => {
    expect(timers.get()).toHaveLength(1);
  });
  expect(timers.get().map((timer) => timer.ms)).toEqual([2000]);
  controller.abort();
  const outcome = await outcomePromise;
  expect(outcome.coverage.oss.errors).toBe(1);
  expect(harness.calls).toBe(1);
  expect(cancelled.get().has(0)).toBe(true);
};

describe("stream retry (part 5)", () => {
  it("cancels the retry pause on stop without waiting", cancelPauseTest);
});

const piReplacingDetector = (detector: Detector, piCalls: Collector<string>): Detector =>
  detector.id === "pi"
    ? {
        ...detector,
        scan: (): Promise<DetectorResult> => {
          piCalls.add("a.ts");
          return Promise.resolve({ status: "ok", findings: [] });
        },
      }
    : detector;

const skippedStreamNotRetriedTest = async (): Promise<void> => {
  const piCalls = createCollector<string>();
  const harness = flakyDeps(5, 2, ["oss", "pi"]);
  const detectors = harness.deps.detectors.map((detector) =>
    piReplacingDetector(detector, piCalls),
  );
  const outcome = await runScan(
    { ...BASE_CONFIG, streams: ["oss", "pi"] },
    {
      ...harness.deps,
      detectors,
      streamSkip: { isSkipped: (id) => id === "pi" },
    },
  );
  expect(piCalls.items()).toEqual([]);
  expect(outcome.coverage.pi).toEqual({
    checked: 0,
    skipped: 1,
    errors: 0,
  });
  expect(outcome.coverage.oss.errors).toBe(1);
  expect(harness.attempts.every((attempt) => attempt.stream === "oss")).toBe(true);
};

describe("stream retry (part 6)", () => {
  it("never retries a skipped stream", skippedStreamNotRetriedTest);
});

const retryingCorpus = (
  detectors: readonly Detector[],
  retrying: ReturnType<typeof createStateCell<boolean>>,
  maxAttempts = 1,
): ScanDeps => ({
  ...retryDeps({
    detectors,
    maxAttempts,
    pauses: createCollector<number>(),
    attempts: createCollector<StreamRetryAttempt>(),
  }),
  discovery: {
    list: () =>
      Promise.resolve(
        Array.from({ length: 8 }, (_, index) => ({
          path: `file-${String(index)}.ts`,
          absPath: `/repo/file-${String(index)}.ts`,
          mode: 0o10_0644,
        })),
      ),
  },
  streamRetry: {
    maxAttempts,
    onRetryAttempt: () => {
      retrying.set(true);
    },
  },
});

describe("bounded retry dispatch", () => {
  it("uses the configured detector concurrency during the retry round", async () => {
    const retrying = createStateCell(false);
    const active = createStateCell(0);
    const peak = createStateCell(0);
    const detector: Detector = {
      id: "oss",
      version: "oss@test",
      scan: async () => {
        if (!retrying.get()) return { status: "error", code: "flaky" };
        active.set(active.get() + 1);
        peak.set(Math.max(peak.get(), active.get()));
        await new Promise((resolve) => setTimeout(resolve, 10));
        active.set(active.get() - 1);
        return { status: "ok", findings: [] };
      },
    };
    const outcome = await runScan(BASE_CONFIG, retryingCorpus([detector], retrying));
    expect(outcome.coverage.oss).toEqual({ checked: 8, skipped: 0, errors: 0 });
    expect(peak.get()).toBe(BASE_CONFIG.concurrency.oss);
  });
});

const batchedRetryDetector = (
  retrying: ReturnType<typeof createStateCell<boolean>>,
  batches: Collector<readonly string[]>,
): Detector => ({
  id: "agw",
  version: "agw@test",
  scan: () => Promise.resolve({ status: "ok", findings: [] }),
  batching: {
    maxItemBytes: 100,
    maxBatchBytes: 100,
    maxMembers: 4,
    scanBatch: (inputs) => {
      if (retrying.get()) batches.add(inputs.map((input) => input.item.path));
      return Promise.resolve(
        inputs.map((input) =>
          retrying.get() || !/file-[0246]\.ts$/u.test(input.item.path)
            ? { status: "ok" as const, findings: [] }
            : { status: "error" as const, code: "flaky" },
        ),
      );
    },
  },
});

describe("retry pack membership", () => {
  it("packs only failed members and leaves the successful stream checked", async () => {
    const retrying = createStateCell(false);
    const batches = createCollector<readonly string[]>();
    const agw = batchedRetryDetector(retrying, batches);
    const scan = vi.fn(() => Promise.resolve({ status: "ok" as const, findings: [] }));
    const oss: Detector = { id: "oss", version: "oss@test", scan };
    const result = await runScan(
      { ...BASE_CONFIG, streams: ["agw", "oss"] },
      retryingCorpus([agw, oss], retrying, 2),
    );
    expect(result.coverage.agw).toEqual({ checked: 8, skipped: 0, errors: 0 });
    expect(result.coverage.oss).toEqual({ checked: 8, skipped: 0, errors: 0 });
    expect(scan).toHaveBeenCalledTimes(8);
    expect(batches.items()).toEqual([["file-0.ts", "file-2.ts", "file-4.ts", "file-6.ts"]]);
  });
});
