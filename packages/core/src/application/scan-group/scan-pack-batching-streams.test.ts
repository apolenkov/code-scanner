import { describe, expect, it } from "vitest";

import type { Detector } from "../../index.js";
import { cacheKey } from "../ports/cache.port.js";
import { createCollector } from "../scan-orchestrator/scan-orchestrator.fixture.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../shared/state-cell.js";
import type { BatchProbe, Files } from "./scan-pack.fixture.js";
import {
  addResumeKeys,
  batchDetector,
  CONFIG,
  depsFor,
  filesOf,
  hasSecret,
  memoryCache,
  small,
} from "./scan-pack.fixture.js";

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

// Two batch-capable streams share the phase-1 dispatch (pi always runs
// its own dispatch phase); the second stream borrows the oss slot.
interface TwoPhaseRequest {
  readonly files: Files;
  readonly a: BatchProbe;
  readonly b: BatchProbe;
  readonly extra?: Partial<ScanConfig>;
  readonly deps?: Partial<ScanDeps>;
}

const twoPhaseOne = (request: TwoPhaseRequest): ReturnType<typeof runScan> =>
  runScan(
    { ...CONFIG, streams: ["agw", "oss"], ...request.extra },
    {
      ...depsFor(request.files, request.a.detector, request.deps),
      detectors: [request.a.detector, request.b.detector],
    },
  );

describe("several batching streams", () => {
  it("routes each stream's own subset through its scanBatch", async () => {
    const files = small(4);
    const agw = batchDetector();
    const second = batchDetector({ id: "oss" });
    const outcome = await twoPhaseOne({ files, a: agw, b: second });
    expect(agw.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(second.batches.flat().toSorted()).toEqual([...files.keys()]);
    expect(agw.singles).toEqual([]);
    expect(second.singles).toEqual([]);
    expect(outcome.coverage.agw).toEqual({ checked: 4, skipped: 0, errors: 0 });
    expect(outcome.coverage.oss).toEqual({ checked: 4, skipped: 0, errors: 0 });
  });
  it("packs a member that only one stream needs", async () => {
    const files = small(2);
    // f001 already has a agw result; only the second stream still needs it.
    const cache = memoryCache([
      [
        cacheKey(`sha-f001.txt-${files.get("f001.txt") ?? ""}`, "agw@test", "cfg"),
        { findings: [] },
      ],
    ]);
    const agw = batchDetector();
    const oss = batchDetector({ id: "oss" });
    await twoPhaseOne({ files, a: agw, b: oss, deps: { cache } });
    expect(agw.batches).toEqual([["f000.txt"]]);
    expect(oss.batches.flat().toSorted()).toEqual(["f000.txt", "f001.txt"]);
  });
});

describe("several batching streams (part 2)", () => {
  it("closes units at the smallest byte bounds of the streams", async () => {
    const agw = batchDetector({ itemBytes: 40, batchBytes: 100 });
    const oss = batchDetector({ id: "oss", itemBytes: 30, batchBytes: 60 });
    const files = filesOf({
      "a.txt": "x".repeat(25),
      "b.txt": "x".repeat(35),
      "c.txt": "x".repeat(30),
    });
    // min itemBytes = 30 → b (35 B) leaves every pack; a+c = 55 B ≤ 60.
    await twoPhaseOne({ files, a: agw, b: oss });
    expect(agw.batches).toEqual([["a.txt", "c.txt"]]);
    expect(oss.batches).toEqual([["a.txt", "c.txt"]]);
    expect(agw.singles).toEqual(["b.txt"]);
    expect(oss.singles).toEqual(["b.txt"]);
  });
});

describe("several batching streams (part 3)", () => {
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
});

describe("pi stream batching (part 2)", () => {
  it("caches a pinned pi stream per file — one change re-scans alone", async () => {
    const cache = memoryCache();
    const first = batchDetector({ id: "pi", provenance: PINNED_PI });
    await runScan(PI_CONFIG, depsFor(small(8), first.detector, { cache }));
    expect(cache.size()).toBe(8);

    const changed = new Map([...small(8), ["f005.txt", "SECRET changed"] as const]);
    const second = batchDetector({ id: "pi", provenance: PINNED_PI });
    const outcome = await runScan(PI_CONFIG, depsFor(changed, second.detector, { cache }));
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
});

describe("pi stream batching (part 3)", () => {
  it("resumes a pinned pi stream per file — no batch, no scan", async () => {
    const files = small(6);
    const persisted = createStateCell<ReadonlyMap<string, { findings: never[] }>>(new Map());
    const first = batchDetector({ id: "pi", provenance: PINNED_PI });
    await runScan(
      PI_CONFIG,
      depsFor(files, first.detector, {
        onGroupCompleted: (group) => {
          addResumeKeys(persisted, group.resumeKeys);
        },
      }),
    );
    expect(persisted.get().size).toBe(6);
    const second = batchDetector({ id: "pi", provenance: PINNED_PI });
    await runScan(
      PI_CONFIG,
      depsFor(files, second.detector, {
        cache: memoryCache(),
        resume: { completed: persisted.get() },
      }),
    );
    expect(second.batches).toEqual([]);
    expect(second.singles).toEqual([]);
  });
});

describe("pi stream batching (part 4)", () => {
  it("a pi detector without batching takes the per-file path", async () => {
    const files = small(6);
    const seen = createCollector<string>();
    const pi: Detector = {
      id: "pi",
      version: "pi@test",
      scan: (input) => {
        seen.add(input.item.path);
        return Promise.resolve(hasSecret(input.item.text));
      },
    };
    await runScan(PI_CONFIG, depsFor(files, pi));
    expect(seen.items().toSorted()).toEqual([...files.keys()]);
  });
});

it("commits completed Pi groups before the last tiny-file batch returns", async () => {
  const tiny = new Map([...small(200)].map(([path, text]) => [path, text.padEnd(50, ".")]));
  const savedBeforeLast = createCollector<number>();
  const completed = createCollector<string>();
  const pi = batchDetector({
    id: "pi",
    maxMembers: 5,
    itemBytes: 100,
    batchBytes: 100_000,
    batch: (inputs) => {
      if (inputs.some((input) => input.item.path === "f199.txt")) {
        savedBeforeLast.add(completed.items().length);
      }
      return Promise.resolve(inputs.map((input) => hasSecret(input.item.text)));
    },
  });
  await runScan(
    PI_CONFIG,
    depsFor(tiny, pi.detector, {
      onGroupCompleted: (group) => {
        completed.add(group.sha256);
      },
    }),
  );
  expect(savedBeforeLast.items()).toEqual([expect.any(Number)]);
  expect(savedBeforeLast.items()[0]).toBeGreaterThan(0);
  expect(pi.batches).toHaveLength(40);
});
