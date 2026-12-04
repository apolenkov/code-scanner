import { describe, expect, it } from "vitest";

import type { Detector, DetectorInput, DetectorResult } from "../index.js";
import type { CacheStore } from "./cache.port.js";
import { cacheKey } from "./cache.port.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["agw"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 2, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const MAX_ITEM = 40;
const MAX_BATCH = 100;

type Files = ReadonlyMap<string, string>;

const filesOf = (entries: Record<string, string>): Files =>
  new Map(Object.entries(entries));

const hasSecret = (text: string): DetectorResult => ({
  status: "ok",
  findings: text.includes("SECRET")
    ? [
        {
          kind: "person-name",
          span: { startLine: 1, endLine: 1 },
          excerpt: "SECRET",
          confidence: "medium",
          detectorVersion: "agw@test",
        },
      ]
    : [],
});

interface BatchProbe {
  readonly detector: Detector;
  readonly batches: string[][];
  readonly singles: string[];
  maxConcurrent: () => number;
}

const batchDetector = (
  options: {
    readonly id?: Detector["id"];
    readonly itemBytes?: number;
    readonly batchBytes?: number;
    readonly provenance?: Detector["piReviewProvenance"];
    readonly batch?: (
      inputs: readonly DetectorInput[],
    ) => Promise<readonly DetectorResult[]>;
  } = {},
): BatchProbe => {
  const batches: string[][] = [];
  const singles: string[] = [];
  const running = { now: 0, max: 0 };
  const detector: Detector = {
    id: options.id ?? "agw",
    version: `${options.id ?? "agw"}@test`,
    ...(options.provenance === undefined
      ? {}
      : { piReviewProvenance: options.provenance }),
    scan: (input) => {
      singles.push(input.item.path);
      return Promise.resolve(hasSecret(input.item.text));
    },
    batching: {
      maxItemBytes: options.itemBytes ?? MAX_ITEM,
      maxBatchBytes: options.batchBytes ?? MAX_BATCH,
      scanBatch: async (inputs) => {
        batches.push(inputs.map((i) => i.item.path));
        running.now += 1;
        running.max = Math.max(running.max, running.now);
        await new Promise((resolve) => setTimeout(resolve, 2));
        running.now -= 1;
        return (
          options.batch?.(inputs) ??
          inputs.map((input) => hasSecret(input.item.text))
        );
      },
    },
  };
  return { detector, batches, singles, maxConcurrent: () => running.max };
};

const memoryCache = (): CacheStore & { readonly size: () => number } => {
  const store = new Map<string, never>();
  return {
    get: (key) => store.get(key),
    set: (key, value) => {
      store.set(key, value as never);
    },
    flush: () => Promise.resolve(),
    size: () => store.size,
  };
};

const depsFor = (
  files: Files,
  detector: Detector,
  extra: Partial<ScanDeps> = {},
): ScanDeps => ({
  detectors: [detector],
  discovery: {
    list: () =>
      Promise.resolve(
        [...files.keys()].map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
        })),
      ),
  },
  fileSource: {
    read: (entry) => {
      const text = files.get(entry.path);
      if (text === undefined) {
        return Promise.resolve({ ok: false, reason: "untracked" } as const);
      }
      return Promise.resolve({
        ok: true,
        item: {
          path: entry.path,
          absPath: entry.absPath,
          // distinct content per file → distinct dedupe groups
          sha256: `sha-${entry.path}-${text}`,
          sizeBytes: Buffer.byteLength(text),
          text,
        },
      } as const);
    },
  },
  cache: memoryCache(),
  now: () => 0,
  monotonicNow: () => 0,
  ...extra,
});

const small = (count: number, secretAt = -1): Files =>
  filesOf(
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `f${String(i).padStart(3, "0")}.txt`,
        i === secretAt ? "SECRET x" : `line ${String(i)}`,
      ]),
    ),
  );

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
   * run's results cacheable and resumable (spec scan-orchestration:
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
