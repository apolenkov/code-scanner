import { describe, expect, expectTypeOf, it } from "vitest";

import type {
  Detector,
  DetectorResult,
  PiReviewProvenance,
  ScanConfig,
  ScanDeps,
} from "../../index.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../shared/state-cell.js";

const config: ScanConfig = {
  targetDir: "/repo",
  streams: ["agw", "pi"],
  maxFileBytes: 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "timing-test",
};

const entry = {
  path: "a.ts",
  absPath: "/repo/a.ts",
  mode: 0o10_0644,
};

const file = {
  path: "a.ts",
  absPath: "/repo/a.ts",
  sha256: "sha-a.ts",
  sizeBytes: 7,
  text: "content",
};

const result = (): DetectorResult => ({ status: "ok", findings: [] });

const detector = (id: Detector["id"]): Detector => ({
  id,
  version: `${id}@timing-test`,
  scan: () => Promise.resolve(result()),
});

const makeDeps = (detectors: readonly Detector[], overrides: Partial<ScanDeps> = {}): ScanDeps => {
  const clock = createStateCell(0);
  const deps = {
    detectors,
    discovery: { list: () => Promise.resolve([entry]) },
    fileSource: {
      read: () => Promise.resolve({ ok: true as const, item: file }),
    },
    cache: {
      get: () => undefined,
      set: () => undefined,
      flush: () => Promise.resolve(),
    },
    now: () => 0,
    monotonicNow: () => {
      const current = clock.get();
      clock.set(current + 10);
      return current;
    },
    ...overrides,
  };
  return deps;
};

const pinnedProvenance: PiReviewProvenance = {
  providerId: "gateway",
  modelId: "model-a",
  modelRevision: "release-42",
  routeFingerprint: "route-42",
  detectorVersion: "pi@timing-test",
  contractVersion: "pi-review-v1",
};

describe("scan timing metrics", () => {
  it("sums actual Pi call durations and measures total wall time monotonically", async () => {
    expectTypeOf<ScanDeps["monotonicNow"]>().toEqualTypeOf<() => number>();

    const outcome = await runScan(config, makeDeps([detector("agw"), detector("pi")]));

    expect(outcome.timings).toEqual({
      totalWallMs: 50,
      piCallMs: 10,
    });
  });
});

describe("scan timing metrics (part 2)", () => {
  it("does not count Pi resume/cache hits as detector-call time", async () => {
    const pi = { ...detector("pi"), piReviewProvenance: pinnedProvenance };
    const resumed = await runScan(
      { ...config, streams: ["pi"] },
      makeDeps([pi], {
        resume: { completed: new Map([["sha-a.ts|pi", { findings: [] }]]) },
      }),
    );
    const cached = await runScan(
      { ...config, streams: ["pi"] },
      makeDeps([pi], {
        cache: {
          get: () => ({ findings: [] }),
          set: () => undefined,
          flush: () => Promise.resolve(),
        },
      }),
    );

    expect(resumed.timings.piCallMs).toBe(0);
    expect(cached.timings.piCallMs).toBe(0);
  });
});
