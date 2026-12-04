// Post-pass retry at the runScan level: a detector failing K times with
// N allowed rounds succeeds when K < N (K pauses) and reports errors
// when K >= N (N pauses); skipped streams are never retried.

import { describe, expect, it } from "vitest";

import type { Detector, DetectorResult } from "./detector.port.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";
import type { StreamRetryAttempt } from "./scan-types.js";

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
  readonly pauses: number[];
  readonly attempts: StreamRetryAttempt[];
}

const flakyDeps = (
  failuresLeft: { count: number },
  maxAttempts: number,
  streams: ScanConfig["streams"] = ["oss"],
): RetryHarness => {
  const state = { calls: 0 };
  const pauses: number[] = [];
  const attempts: StreamRetryAttempt[] = [];
  const flaky: Detector = {
    id: "oss",
    version: "oss@test",
    scan: () => {
      state.calls += 1;
      return Promise.resolve(
        failuresLeft.count-- > 0
          ? { status: "error", code: "flaky" }
          : { status: "ok", findings: [] },
      );
    },
  };
  const detectors: Detector[] =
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
  const deps: ScanDeps = {
    detectors,
    discovery: {
      list: () =>
        Promise.resolve([
          { path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 },
        ]),
    },
    fileSource: {
      read: (e) => Promise.resolve({ ok: true, item: itemOf(e.path) } as const),
    },
    cache: {
      get: () => undefined,
      set: () => undefined,
      flush: () => Promise.resolve(),
    },
    now: () => 0,
    monotonicNow: () => 0,
    setTimer: (fn, ms) => {
      pauses.push(ms);
      fn();
      return () => undefined;
    },
    streamRetry: {
      maxAttempts,
      onRetryAttempt: (attempt) => attempts.push(attempt),
    },
  };
  return {
    deps,
    get calls() {
      return state.calls;
    },
    pauses,
    attempts,
  };
};

describe("stream retry", () => {
  it("reports a safe failure when the recovered result cannot be flushed", async () => {
    const harness = flakyDeps({ count: 1 }, 1);
    const state = { flushes: 0 };
    await expect(
      runScan(BASE_CONFIG, {
        ...harness.deps,
        cache: {
          ...harness.deps.cache,
          flush: () => {
            state.flushes += 1;
            return state.flushes === 1
              ? Promise.resolve()
              : Promise.reject(new Error("synthetic-private-location"));
          },
        },
      }),
    ).rejects.toThrow("cache-flush-failed");
  });

  it("recovers when failures run out before the rounds do", async () => {
    const harness = flakyDeps({ count: 1 }, 2);
    const outcome = await runScan(BASE_CONFIG, harness.deps);
    expect(outcome.status).toBe("completed");
    expect(outcome.coverage.oss).toEqual({
      checked: 1,
      skipped: 0,
      errors: 0,
    });
    expect(harness.calls).toBe(2);
    expect(harness.pauses).toEqual([2000]);
    expect(harness.attempts).toEqual([
      { stream: "oss", attempt: 1, maxAttempts: 2 },
    ]);
  });

  it("reports errors after the rounds run out", async () => {
    const harness = flakyDeps({ count: 5 }, 2);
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

  it("stays off without retry control", async () => {
    const harness = flakyDeps({ count: 1 }, 2);
    const { streamRetry: _ignored, ...plain } = harness.deps;
    const outcome = await runScan(BASE_CONFIG, plain);
    expect(outcome.coverage.oss.errors).toBe(1);
    expect(harness.calls).toBe(1);
    expect(harness.pauses).toEqual([]);
  });

  it("cancels the retry pause on stop without waiting", async () => {
    const controller = new AbortController();
    const timers: {
      readonly fn: () => void;
      readonly ms: number;
      cancelled: boolean;
    }[] = [];
    const harness = flakyDeps({ count: 5 }, 2);
    const deps: ScanDeps = {
      ...harness.deps,
      signal: controller.signal,
      setTimer: (fn, ms) => {
        const entry = { fn, ms, cancelled: false };
        timers.push(entry);
        return () => {
          entry.cancelled = true;
        };
      },
    };
    const outcomePromise = runScan(BASE_CONFIG, deps);
    for (let i = 0; i < 100 && timers.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(timers.map((timer) => timer.ms)).toEqual([2000]);
    controller.abort();
    const outcome = await outcomePromise;
    expect(outcome.coverage.oss.errors).toBe(1);
    expect(harness.calls).toBe(1);
    expect(timers[0]?.cancelled).toBe(true);
  });

  it("never retries a skipped stream", async () => {
    const piCalls: string[] = [];
    const harness = flakyDeps({ count: 5 }, 2, [
      "oss",
      "pi",
    ] as ScanConfig["streams"]);
    const detectors = harness.deps.detectors.map((detector) =>
      detector.id === "pi"
        ? {
            ...detector,
            scan: (): Promise<DetectorResult> => {
              piCalls.push("a.ts");
              return Promise.resolve({ status: "ok", findings: [] });
            },
          }
        : detector,
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"] },
      {
        ...harness.deps,
        detectors,
        streamSkip: { isSkipped: (id) => id === "pi" },
      },
    );
    expect(piCalls).toEqual([]);
    expect(outcome.coverage.pi).toEqual({
      checked: 0,
      skipped: 1,
      errors: 0,
    });
    expect(outcome.coverage.oss.errors).toBe(1);
    expect(harness.attempts.every((attempt) => attempt.stream === "oss")).toBe(
      true,
    );
  });
});
