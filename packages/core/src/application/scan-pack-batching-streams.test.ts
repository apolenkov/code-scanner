import { describe, expect, it } from "vitest";

import type { Detector } from "../index.js";
import { cacheKey } from "./cache.port.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";
import type { BatchProbe, Files } from "./scan-pack.fixture.js";
import {
  batchDetector,
  CONFIG,
  depsFor,
  filesOf,
  hasSecret,
  memoryCache,
  small,
} from "./scan-pack.fixture.js";

describe("several batching streams", () => {
  // Two batch-capable streams share the phase-1 dispatch (pi always runs
  // its own dispatch phase); the second stream borrows the oss slot.
  const twoPhaseOne = (
    files: Files,
    a: BatchProbe,
    b: BatchProbe,
    extra: Partial<ScanConfig> = {},
    deps: Partial<ScanDeps> = {},
  ) =>
    runScan(
      { ...CONFIG, streams: ["agw", "oss"], ...extra },
      {
        ...depsFor(files, a.detector, deps),
        detectors: [a.detector, b.detector],
      },
    );

  it("routes each stream's own subset through its scanBatch", async () => {
    const files = small(4);
    const agw = batchDetector();
    const second = batchDetector({ id: "oss" });
    const outcome = await twoPhaseOne(files, agw, second);
    expect(agw.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(second.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(agw.singles).toEqual([]);
    expect(second.singles).toEqual([]);
    expect(outcome.coverage.agw).toEqual({ checked: 4, skipped: 0, errors: 0 });
    expect(outcome.coverage.oss).toEqual({ checked: 4, skipped: 0, errors: 0 });
  });

  it("packs a member that only one stream needs", async () => {
    const files = small(2);
    const cache = memoryCache();
    // f001 already has a agw result; only the second stream still needs it.
    cache.set(
      cacheKey(
        `sha-f001.txt-${files.get("f001.txt") ?? ""}`,
        "agw@test",
        "cfg",
      ),
      { findings: [] },
    );
    const agw = batchDetector();
    const oss = batchDetector({ id: "oss" });
    await twoPhaseOne(files, agw, oss, {}, { cache });
    expect(agw.batches).toEqual([["f000.txt"]]);
    expect(oss.batches.flat().toSorted()).toEqual(["f000.txt", "f001.txt"]);
  });

  it("closes units at the smallest byte bounds of the streams", async () => {
    const agw = batchDetector({ itemBytes: 40, batchBytes: 100 });
    const oss = batchDetector({ id: "oss", itemBytes: 30, batchBytes: 60 });
    const files = filesOf({
      "a.txt": "x".repeat(25),
      "b.txt": "x".repeat(35),
      "c.txt": "x".repeat(30),
    });
    // min itemBytes = 30 → b (35 B) leaves every pack; a+c = 55 B ≤ 60.
    await twoPhaseOne(files, agw, oss);
    expect(agw.batches).toEqual([["a.txt", "c.txt"]]);
    expect(oss.batches).toEqual([["a.txt", "c.txt"]]);
    expect(agw.singles).toEqual(["b.txt"]);
    expect(oss.singles).toEqual(["b.txt"]);
  });

  it("does not pack a group past piMaxFiles for the pi stream", async () => {
    const files = small(3);
    const agw = batchDetector();
    const pi = batchDetector({ id: "pi" });
    const outcome = await runScan(
      { ...CONFIG, streams: ["agw", "pi"], piMaxFiles: 2 },
      {
        ...depsFor(files, agw.detector),
        detectors: [agw.detector, pi.detector],
      },
    );
    expect(pi.batches).toEqual([["f000.txt", "f001.txt"]]);
    expect(pi.singles).toEqual([]);
    expect(agw.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(outcome.coverage.pi).toEqual({ checked: 2, skipped: 1, errors: 0 });
  });
});

describe("pi stream batching", () => {
  const PI_CONFIG: ScanConfig = { ...CONFIG, streams: ["pi"] };
  /** Pinned Pi provenance — modelRevision + routeFingerprint make this
   * run's results cacheable and resumable (spec scan-orchestration-cache:
   * unpinned pi results are never persisted). */
  const PINNED_PI: Detector["piReviewProvenance"] = {
    providerId: "relay",
    modelId: "m1",
    modelRevision: "rev-1",
    routeFingerprint: "route-1",
    detectorVersion: "pi@test",
    contractVersion: "pi-review-v1",
  };

  it("batches an opted-in pi stream with per-file results", async () => {
    const files = small(10);
    const pi = batchDetector({ id: "pi", provenance: PINNED_PI });
    const outcome = await runScan(PI_CONFIG, depsFor(files, pi.detector));
    expect(pi.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(pi.singles).toEqual([]);
    expect(outcome.coverage.pi).toEqual({ checked: 10, skipped: 0, errors: 0 });
    expect(outcome.status).toBe("completed");
  });

  it("agw and pi batch their own subsets in one run", async () => {
    const files = small(8);
    const agw = batchDetector();
    const pi = batchDetector({ id: "pi", provenance: PINNED_PI });
    const outcome = await runScan(
      { ...CONFIG, streams: ["agw", "pi"] },
      {
        ...depsFor(files, agw.detector),
        detectors: [agw.detector, pi.detector],
      },
    );
    expect(agw.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(pi.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(agw.singles).toEqual([]);
    expect(pi.singles).toEqual([]);
    expect(outcome.coverage.agw.checked).toBe(8);
    expect(outcome.coverage.pi.checked).toBe(8);
  });

  it("caches a pinned pi stream per file — one change re-scans alone", async () => {
    const cache = memoryCache();
    const first = batchDetector({ id: "pi", provenance: PINNED_PI });
    await runScan(PI_CONFIG, depsFor(small(8), first.detector, { cache }));
    expect(cache.size()).toBe(8);

    const changed = new Map(small(8));
    changed.set("f005.txt", "SECRET changed");
    const second = batchDetector({ id: "pi", provenance: PINNED_PI });
    const outcome = await runScan(
      PI_CONFIG,
      depsFor(changed, second.detector, { cache }),
    );
    // A one-member unit takes the ordinary path — cache isolation is per
    // file. Cache hits still count as checked coverage.
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual(["f005.txt"]);
    expect(outcome.coverage.pi).toEqual({ checked: 8, skipped: 0, errors: 0 });
  });

  it("an unpinned pi stream never touches the cache", async () => {
    const cache = memoryCache();
    const first = batchDetector({ id: "pi" }); // no provenance → unpinned
    await runScan(PI_CONFIG, depsFor(small(6), first.detector, { cache }));
    expect(cache.size()).toBe(0);
    const second = batchDetector({ id: "pi" });
    await runScan(PI_CONFIG, depsFor(small(6), second.detector, { cache }));
    // Nothing was stored — every member is re-packed and re-scanned.
    expect(second.batches.flat().toSorted()).toEqual([...small(6).keys()]);
    expect(cache.size()).toBe(0);
  });

  it("resumes a pinned pi stream per file — no batch, no scan", async () => {
    const files = small(6);
    const persisted = new Map<string, { findings: never[] }>();
    const first = batchDetector({ id: "pi", provenance: PINNED_PI });
    await runScan(
      PI_CONFIG,
      depsFor(files, first.detector, {
        onGroupCompleted: (group) => {
          for (const key of group.resumeKeys) {
            persisted.set(key, { findings: [] });
          }
        },
      }),
    );
    expect(persisted.size).toBe(6);
    const second = batchDetector({ id: "pi", provenance: PINNED_PI });
    await runScan(
      PI_CONFIG,
      depsFor(files, second.detector, {
        cache: memoryCache(),
        resume: { completed: persisted },
      }),
    );
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual([]);
  });

  it("a pi detector without batching takes the per-file path", async () => {
    const files = small(6);
    const seen: string[] = [];
    const pi: Detector = {
      id: "pi",
      version: "pi@test",
      scan: (input) => {
        seen.push(input.item.path);
        return Promise.resolve(hasSecret(input.item.text));
      },
    };
    await runScan(PI_CONFIG, depsFor(files, pi));
    expect(seen.toSorted()).toEqual([...files.keys()]);
  });
});
