import { describe, expect, it } from "vitest";

import type { Detector } from "../index.js";
import { runScan } from "./scan-orchestrator.js";
import type { BatchProbe } from "./scan-pack.fixture.js";
import {
  batchDetector,
  CONFIG,
  depsFor,
  filesOf,
  hasSecret,
  MAX_BATCH,
  MAX_ITEM,
  memoryCache,
  small,
} from "./scan-pack.fixture.js";

describe("runScan packing of small files", () => {
  it("sends small files in shared batches, per-file results intact", async () => {
    const files = small(32, 7);
    const probe = batchDetector();
    const outcome = await runScan(CONFIG, depsFor(files, probe.detector));
    expect(probe.singles).toEqual([]);
    expect(probe.batches.flat().toSorted()).toEqual(
      [...files.keys()].toSorted(),
    );
    expect(probe.batches.length).toBeLessThan(files.size / 3);
    expect(outcome.findings.map((f) => f.paths)).toEqual([["f007.txt"]]);
    expect(outcome.coverage.agw).toEqual({
      checked: 32,
      skipped: 0,
      errors: 0,
    });
    expect(outcome.status).toBe("completed");
  });

  it("is deterministic and respects the byte budgets", async () => {
    const files = filesOf({
      ...Object.fromEntries(small(25)),
      "big.txt": "x".repeat(MAX_ITEM + 1),
    });
    const runOnce = async () => {
      const probe = batchDetector();
      await runScan(CONFIG, depsFor(files, probe.detector));
      return probe;
    };
    const first = await runOnce();
    const second = await runOnce();
    const sorted = (p: BatchProbe) => p.batches.map((b) => [...b]).toSorted();
    expect(sorted(second)).toEqual(sorted(first));
    expect(first.singles).toEqual(["big.txt"]);
    for (const batch of first.batches) {
      const bytes = batch.reduce(
        (sum, path) => sum + Buffer.byteLength(files.get(path) ?? ""),
        0,
      );
      expect(bytes).toBeLessThanOrEqual(MAX_BATCH);
    }
  });

  it("a lone small file takes the ordinary per-file path", async () => {
    const probe = batchDetector();
    await runScan(CONFIG, depsFor(small(1), probe.detector));
    expect(probe.batches).toEqual([]);
    expect(probe.singles).toEqual(["f000.txt"]);
  });

  it("changing one file re-requests only that file (cache isolation)", async () => {
    const cache = memoryCache();
    const first = batchDetector();
    await runScan(CONFIG, depsFor(small(20), first.detector, { cache }));
    expect(cache.size()).toBe(20);

    const changed = new Map(small(20));
    changed.set("f005.txt", "SECRET changed");
    const second = batchDetector();
    const outcome = await runScan(
      CONFIG,
      depsFor(changed, second.detector, { cache }),
    );
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual(["f005.txt"]);
    expect(outcome.findings.map((f) => f.paths)).toEqual([["f005.txt"]]);
  });

  it("does not send resumed groups", async () => {
    const files = small(12);
    const persisted = new Map<string, { findings: never[] }>();
    const first = batchDetector();
    await runScan(
      CONFIG,
      depsFor(files, first.detector, {
        onGroupCompleted: (group) => {
          for (const key of group.resumeKeys)
            persisted.set(key, { findings: [] });
        },
      }),
    );
    expect(persisted.size).toBe(12);
    const second = batchDetector();
    await runScan(
      CONFIG,
      depsFor(files, second.detector, {
        cache: memoryCache(),
        resume: { completed: persisted },
      }),
    );
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual([]);
  });

  it("emits one group-completed event per file", async () => {
    const seen: string[] = [];
    const probe = batchDetector();
    await runScan(
      CONFIG,
      depsFor(small(15), probe.detector, {
        onGroupCompleted: (group) => {
          seen.push(...group.paths);
          expect(group.resumeKeys).toHaveLength(1);
        },
      }),
    );
    expect(seen.toSorted()).toEqual([...small(15).keys()].toSorted());
  });

  it("a wrong result count marks every member detector-unhandled", async () => {
    const probe = batchDetector({ batch: () => Promise.resolve([]) });
    const outcome = await runScan(CONFIG, depsFor(small(10), probe.detector));
    expect(outcome.coverage.agw.errors).toBe(10);
    expect(
      outcome.diagnostics.every((d) => d.code === "detector-unhandled"),
    ).toBe(true);
  });

  it("a throwing scanBatch does not kill the run", async () => {
    const probe = batchDetector({
      batch: () => Promise.reject(new Error("x")),
    });
    const outcome = await runScan(CONFIG, depsFor(small(10), probe.detector));
    expect(outcome.coverage.agw.errors).toBe(10);
  });

  it("a member that changed on disk errors alone", async () => {
    const files = small(10);
    const base = depsFor(files, batchDetector().detector);
    let reads = 0;
    const probe = batchDetector();
    const outcome = await runScan(CONFIG, {
      ...base,
      detectors: [probe.detector],
      fileSource: {
        read: async (entry, options) => {
          const result = await base.fileSource.read(entry, options);
          reads += 1;
          // second read of f003 (the re-read) sees different content
          return entry.path === "f003.txt" && reads > 10 && result.ok
            ? { ...result, item: { ...result.item, sha256: "drifted" } }
            : result;
        },
      },
    });
    expect(outcome.coverage.agw).toEqual({ checked: 9, skipped: 0, errors: 1 });
    expect(probe.batches.flat()).not.toContain("f003.txt");
  });

  it("scans nothing when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const probe = batchDetector();
    const outcome = await runScan(
      CONFIG,
      depsFor(small(10), probe.detector, { signal: controller.signal }),
    );
    expect(probe.batches).toEqual([]);
    expect(outcome.coverage.agw.checked).toBe(0);
  });

  it("a manual stop during the shared call marks every member skipped", async () => {
    const controller = new AbortController();
    const probe = batchDetector({
      batch: (inputs) => {
        controller.abort();
        return Promise.resolve(
          inputs.map(() => ({
            status: "skipped" as const,
            reason: "cancelled",
          })),
        );
      },
    });
    const outcome = await runScan(
      CONFIG,
      depsFor(small(4), probe.detector, { signal: controller.signal }),
    );
    expect(outcome.coverage.agw).toEqual({ checked: 0, skipped: 4, errors: 0 });
  });

  it("a deadline reached during the shared call keeps the finished result", async () => {
    let clock = 0;
    const completed: string[] = [];
    const probe = batchDetector({
      batch: (inputs) => {
        clock = 2000;
        return Promise.resolve(
          inputs.map((input) => hasSecret(input.item.text)),
        );
      },
    });
    const outcome = await runScan(
      CONFIG,
      depsFor(small(4), probe.detector, {
        now: () => clock,
        deadline: { at: 1000, graceMs: 30_000 },
        onGroupCompleted: (group) => {
          completed.push(...group.paths);
        },
      }),
    );
    expect(probe.batches).toHaveLength(1);
    expect(outcome.coverage.agw).toEqual({ checked: 4, skipped: 0, errors: 0 });
    expect(completed).toHaveLength(4);
  });

  it("a deadline during the shared call does not start the other streams", async () => {
    let clock = 0;
    const ossScanned: string[] = [];
    const probe = batchDetector({
      batch: (inputs) => {
        clock = 2000;
        return Promise.resolve(
          inputs.map((input) => hasSecret(input.item.text)),
        );
      },
    });
    const oss: Detector = {
      id: "oss",
      version: "oss@test",
      scan: (input) => {
        ossScanned.push(input.item.path);
        return Promise.resolve({ status: "ok", findings: [] });
      },
    };
    await runScan(
      { ...CONFIG, streams: ["agw", "oss"] },
      {
        ...depsFor(small(4), probe.detector, {
          now: () => clock,
          deadline: { at: 1000, graceMs: 30_000 },
        }),
        detectors: [probe.detector, oss],
      },
    );
    expect(probe.batches).toHaveLength(1);
    expect(ossScanned).toEqual([]);
  });

  it("bounds concurrent batches by the agw concurrency", async () => {
    const probe = batchDetector();
    await runScan(CONFIG, depsFor(small(200), probe.detector));
    expect(probe.maxConcurrent()).toBeLessThanOrEqual(CONFIG.concurrency.agw);
    expect(probe.maxConcurrent()).toBeGreaterThan(1);
  });

  it("leaves detectors without batching untouched", async () => {
    const singles: string[] = [];
    const plain: Detector = {
      id: "agw",
      version: "agw@test",
      scan: (input) => {
        singles.push(input.item.path);
        return Promise.resolve(hasSecret(input.item.text));
      },
    };
    await runScan(CONFIG, depsFor(small(10), plain));
    expect(singles).toHaveLength(10);
  });
});
