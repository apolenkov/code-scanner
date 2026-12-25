import { describe, expect, it } from "vitest";

import type { Detector } from "../../index.js";
import { createCollector } from "../scan-orchestrator/scan-orchestrator.fixture.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../shared/state-cell.js";
import type { BatchProbe } from "./scan-pack.fixture.js";
import {
  addResumeKeys,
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

const deadlineProbe = (clock: ReturnType<typeof createStateCell<number>>): BatchProbe =>
  batchDetector({
    batch: (inputs) => {
      clock.set(2000);
      return Promise.resolve(inputs.map((input) => hasSecret(input.item.text)));
    },
  });

describe("runScan packing of small files", () => {
  it("sends small files in shared batches, per-file results intact", async () => {
    const files = small(32, 7);
    const probe = batchDetector();
    const outcome = await runScan(CONFIG, depsFor(files, probe.detector));
    expect(probe.singles).toEqual([]);
    expect(probe.batches.flat().toSorted((a, b) => a.localeCompare(b))).toEqual(
      [...files.keys()].toSorted((a, b) => a.localeCompare(b)),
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
});

describe("runScan packing of small files (part 2)", () => {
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
    const sorted = (p: BatchProbe) =>
      p.batches.map((b) => [...b]).toSorted((a, b) => String(a).localeCompare(String(b)));
    expect(sorted(second)).toEqual(sorted(first));
    expect(first.singles).toEqual(["big.txt"]);
    first.batches.forEach((batch) => {
      const bytes = batch.reduce((sum, path) => sum + Buffer.byteLength(files.get(path) ?? ""), 0);
      expect(bytes).toBeLessThanOrEqual(MAX_BATCH);
    });
  });
  it("a lone small file takes the ordinary per-file path", async () => {
    const probe = batchDetector();
    await runScan(CONFIG, depsFor(small(1), probe.detector));
    expect(probe.batches).toEqual([]);
    expect(probe.singles).toEqual(["f000.txt"]);
  });
});

describe("runScan packing of small files (part 3)", () => {
  it("changing one file re-requests only that file (cache isolation)", async () => {
    const cache = memoryCache();
    const first = batchDetector();
    await runScan(CONFIG, depsFor(small(20), first.detector, { cache }));
    expect(cache.size()).toBe(20);

    const changed = new Map([...small(20), ["f005.txt", "SECRET changed"] as const]);
    const second = batchDetector();
    const outcome = await runScan(CONFIG, depsFor(changed, second.detector, { cache }));
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual(["f005.txt"]);
    expect(outcome.findings.map((f) => f.paths)).toEqual([["f005.txt"]]);
  });
});

describe("runScan packing of small files (part 4)", () => {
  it("does not send resumed groups", async () => {
    const files = small(12);
    const persisted = createStateCell<ReadonlyMap<string, { findings: never[] }>>(new Map());
    const first = batchDetector();
    await runScan(
      CONFIG,
      depsFor(files, first.detector, {
        onGroupCompleted: (group) => {
          addResumeKeys(persisted, group.resumeKeys);
        },
      }),
    );
    expect(persisted.get().size).toBe(12);
    const second = batchDetector();
    await runScan(
      CONFIG,
      depsFor(files, second.detector, {
        cache: memoryCache(),
        resume: { completed: persisted.get() },
      }),
    );
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual([]);
  });
});

describe("runScan packing of small files (part 5)", () => {
  it("emits one group-completed event per file", async () => {
    const seen = createCollector<string>();
    const probe = batchDetector();
    await runScan(
      CONFIG,
      depsFor(small(15), probe.detector, {
        onGroupCompleted: (group) => {
          group.paths.forEach((path) => {
            seen.add(path);
          });
          expect(group.resumeKeys).toHaveLength(1);
        },
      }),
    );
    expect(seen.items().toSorted((a, b) => a.localeCompare(b))).toEqual(
      [...small(15).keys()].toSorted((a, b) => a.localeCompare(b)),
    );
  });
  it("a wrong result count marks every member detector-unhandled", async () => {
    const probe = batchDetector({ batch: () => Promise.resolve([]) });
    const outcome = await runScan(CONFIG, depsFor(small(10), probe.detector));
    expect(outcome.coverage.agw.errors).toBe(10);
    expect(outcome.diagnostics.every((d) => d.code === "detector-unhandled")).toBe(true);
  });
});

describe("runScan packing of small files (part 6)", () => {
  it("a throwing scanBatch does not kill the run", async () => {
    const probe = batchDetector({
      batch: () => Promise.reject(new Error("x")),
    });
    const outcome = await runScan(CONFIG, depsFor(small(10), probe.detector));
    expect(outcome.coverage.agw.errors).toBe(10);
  });
});

describe("runScan packing of small files (part 7)", () => {
  it("a member that changed on disk errors alone", async () => {
    const files = small(10);
    const base = depsFor(files, batchDetector().detector);
    const reads = createStateCell(0);
    const probe = batchDetector();
    const outcome = await runScan(CONFIG, {
      ...base,
      detectors: [probe.detector],
      fileSource: {
        read: async (entry, options) => {
          const result = await base.fileSource.read(entry, options);
          reads.set(reads.get() + 1);
          // second read of f003 (the re-read) sees different content
          return entry.path === "f003.txt" && reads.get() > 10 && result.ok
            ? { ...result, item: { ...result.item, sha256: "drifted" } }
            : result;
        },
      },
    });
    expect(outcome.coverage.agw).toEqual({ checked: 9, skipped: 0, errors: 1 });
    expect(probe.batches.flat()).not.toContain("f003.txt");
  });
});

describe("runScan packing of small files (part 8)", () => {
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
});

describe("runScan packing of small files (part 9)", () => {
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
});

describe("runScan packing of small files (part 10)", () => {
  it("a deadline reached during the shared call keeps the finished result", async () => {
    const clock = createStateCell(0);
    const completed = createCollector<string>();
    const probe = deadlineProbe(clock);
    const outcome = await runScan(
      CONFIG,
      depsFor(small(4), probe.detector, {
        now: () => clock.get(),
        deadline: { at: 1000, graceMs: 30_000 },
        onGroupCompleted: (group) => {
          group.paths.forEach((path) => {
            completed.add(path);
          });
        },
      }),
    );
    expect(probe.batches).toHaveLength(1);
    expect(outcome.coverage.agw).toEqual({ checked: 4, skipped: 0, errors: 0 });
    expect(completed.items()).toHaveLength(4);
  });
});

describe("runScan packing of small files (part 11)", () => {
  it("a deadline during the shared call does not start the other streams", async () => {
    const clock = createStateCell(0);
    const ossScanned = createCollector<string>();
    const probe = deadlineProbe(clock);
    const oss: Detector = {
      id: "oss",
      version: "oss@test",
      scan: (input) => {
        ossScanned.add(input.item.path);
        return Promise.resolve({ status: "ok", findings: [] });
      },
    };
    await runScan(
      { ...CONFIG, streams: ["agw", "oss"] },
      {
        ...depsFor(small(4), probe.detector, {
          now: () => clock.get(),
          deadline: { at: 1000, graceMs: 30_000 },
        }),
        detectors: [probe.detector, oss],
      },
    );
    expect(probe.batches).toHaveLength(1);
    expect(ossScanned.items()).toEqual([]);
  });
});

describe("runScan packing of small files (part 12)", () => {
  it("bounds concurrent batches by the agw concurrency", async () => {
    const probe = batchDetector();
    await runScan(CONFIG, depsFor(small(200), probe.detector));
    expect(probe.maxConcurrent()).toBeLessThanOrEqual(CONFIG.concurrency.agw);
    expect(probe.maxConcurrent()).toBeGreaterThan(1);
  });
  it("leaves detectors without batching untouched", async () => {
    const singles = createCollector<string>();
    const plain: Detector = {
      id: "agw",
      version: "agw@test",
      scan: (input) => {
        singles.add(input.item.path);
        return Promise.resolve(hasSecret(input.item.text));
      },
    };
    await runScan(CONFIG, depsFor(small(10), plain));
    expect(singles.items()).toHaveLength(10);
  });
});
