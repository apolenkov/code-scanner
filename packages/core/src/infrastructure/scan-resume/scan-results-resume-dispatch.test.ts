import { describe, expect, it, vi } from "vitest";

import type { CacheStore } from "../../application/ports/cache.port.js";
import type { DetectorResult } from "../../application/ports/detector.port.js";
import type {
  GroupCompleted,
  ScanDeps,
} from "../../application/scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../../application/scan-orchestrator/scan-orchestrator.js";
import type { PiReviewProvenance } from "../../domain/finding/finding.js";
import {
  BASE_CONFIG,
  type Collector,
  type Counters,
  createCollector,
  createCounters,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
  resumeMap,
  SERIAL,
} from "./scan-results-resume.fixture.js";

const piProvenance = (modelRevision: string, routeFingerprint: string): PiReviewProvenance => ({
  providerId: "gateway",
  modelId: "model-a",
  modelRevision,
  routeFingerprint,
  detectorVersion: "pi@test",
  contractVersion: "pi-review-v1",
});

const cacheWithSpies = (): {
  readonly cache: CacheStore;
  readonly get: ReturnType<typeof vi.fn>;
  readonly set: ReturnType<typeof vi.fn>;
} => {
  const get = vi.fn(() => ({ findings: [] }));
  const set = vi.fn();
  return { cache: { get, set, flush: () => Promise.resolve() }, get, set };
};

const abortingDetector = (order: Collector<string>): ReturnType<typeof detectorStub> =>
  detectorStub(
    "oss",
    (input) =>
      new Promise<DetectorResult>((resolve) => {
        const path = input.item.path;
        input.signal.addEventListener("abort", () => {
          order.add(`settled:${path}`);
          resolve({ status: "error", code: "oss-aborted" });
        });
      }),
  );

const failingDeps = (base: ScanDeps, reads: Counters, internalError: Error): ScanDeps => ({
  ...base,
  fileSource: {
    read: (e, o) => {
      if (e.path === "b.ts" && reads.bump(e.path) === 2) {
        return Promise.reject(internalError);
      }
      return base.fileSource.read(e, o);
    },
  },
});

const racingErrorDeps = (
  base: ScanDeps,
  gateA: PromiseWithResolvers<undefined>,
  errors: { readonly a: Error; readonly b: Error; readonly reads: Counters },
): ScanDeps => ({
  ...base,
  fileSource: {
    read: async (e, o) => {
      const n = errors.reads.bump(e.path);
      if (n === 2 && e.path === "a.ts") {
        // a's re-read error lands only after b's has propagated.
        await gateA.promise;
        throw errors.a;
      }
      if (n === 2 && e.path === "b.ts") {
        gateA.resolve(undefined);
        throw errors.b;
      }
      return base.fileSource.read(e, o);
    },
  },
});

describe("stream dedupe", () => {
  it("streams ['pi','pi'] calls pi once and counts coverage once", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const pi = detectorStub("pi", () => okResult([rawFinding("internal-domain", 1, "pi@test")]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi", "pi"] },
      depsFor(files, [pi, { ...pi }]),
    );
    expect(pi.calls).toEqual(["a.ts"]);
    expect(out.coverage.pi).toEqual({ checked: 1, skipped: 0, errors: 0 });
    expect(out.usage.piCalls).toBe(1);
    expect(out.findings).toHaveLength(1);
  });
});

describe("Pi-only usage accounting", () => {
  it("usage reported by non-pi streams never lands in piTokens", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () => ({
      status: "ok",
      findings: [],
      usage: { input: 500, output: 50 },
    }));
    const agw = detectorStub("agw", () => ({
      status: "error",
      code: "agw-deadline",
      usage: { input: 7, output: 2 },
    }));
    const pi = detectorStub("pi", () => ({
      status: "ok",
      findings: [],
      usage: { input: 10, output: 5 },
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw", "pi"] },
      depsFor(files, [oss, agw, pi]),
    );
    expect(out.usage).toEqual({
      piTokens: { input: 10, output: 5 },
      piCalls: 1,
      piAttempts: 1,
    });
  });
});

describe("Pi-only usage accounting (part 2)", () => {
  it("a cached or resumed pi stream adds no pi call", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const pi = detectorStub("pi", () => ({
      status: "ok",
      findings: [],
      usage: { input: 10, output: 5 },
    }));
    const pinnedPi = {
      ...pi,
      piReviewProvenance: piProvenance("release-42", "route-42"),
    };
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...depsFor(files, [pinnedPi]),
        resume: { completed: resumeMap([["a.ts|pi", []]]) },
      },
    );
    expect(pi.calls).toEqual([]);
    expect(out.usage).toEqual({
      piTokens: { input: 0, output: 0 },
      piCalls: 0,
      piAttempts: 0,
    });
  });
});

describe("Pi results without an immutable model revision", () => {
  it("re-runs despite same-fingerprint resume and cache entries", async () => {
    const files = new Map([["a.ts", { text: "a", sha: "same-sha" }]]);
    const piBase = detectorStub("pi", () =>
      okResult([rawFinding("corporate-sensitive", 1, "pi@test")]),
    );
    const pi = { ...piBase, piReviewProvenance: piProvenance("unknown", "route-v1") };
    const { cache, get, set } = cacheWithSpies();
    const resumedEvents = createCollector<GroupCompleted>();

    await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...depsFor(files, [pi], cache),
        resume: { completed: resumeMap([["a.ts|pi", []]]) },
        onGroupCompleted: (group) => {
          resumedEvents.add(group);
        },
      },
    );
    await runScan({ ...BASE_CONFIG, streams: ["pi"] }, depsFor(files, [pi], cache));

    expect(piBase.calls).toEqual(["a.ts", "a.ts"]);
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(resumedEvents.items()).toHaveLength(1);
    expect(resumedEvents.items()[0]?.resumeKeys).toEqual([]);
  });
});

describe("safe skipped reasons", () => {
  it("an allowlisted detector skip reason is preserved as a diagnostic", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const out = await runScan({ ...BASE_CONFIG, streams: ["pi"] }, depsFor(files, [pi]));
    expect(out.diagnostics).toEqual([
      expect.objectContaining({
        code: "pi-file-too-large",
        path: "a.ts",
        detector: "pi",
      }),
    ]);
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
  });
});

describe("safe skipped reasons (part 2)", () => {
  it("an arbitrary skip reason collapses to the generic diagnostic code", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const leak = "AKIAIOSFODNN7EXAMPLE";
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: `refused because ${leak}`,
    }));
    const out = await runScan({ ...BASE_CONFIG, streams: ["pi"] }, depsFor(files, [pi]));
    expect(out.diagnostics).toEqual([expect.objectContaining({ code: "detector-diagnostic" })]);
    expect(JSON.stringify(out)).not.toContain(leak);
  });
});

describe("fail-fast dispatch", () => {
  it("an internal failure stops new issuance, aborts active work and rethrows the first error", async () => {
    const order = createCollector<string>();
    // a's detector call hangs until its signal aborts; b's re-read throws
    // an internal port error while a is in flight — deterministic, since
    // the throw is bound to the path, not to interleaving. c/d are never
    // admitted — `oss.calls` staying ["a.ts"] proves no new work issued.
    const oss = abortingDetector(order);
    const internalError = new Error("disk exploded");
    const base = depsFor(
      new Map(
        ["a.ts", "b.ts", "c.ts", "d.ts"].map((p) => [p, { text: p }] as [string, { text: string }]),
      ),
      [oss],
    );
    const deps = failingDeps(base, createCounters(), internalError);
    const running = runScan({ ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL }, deps);
    const observed = running.then(
      () => "resolved" as const,
      (error: unknown) => {
        order.add("rejected");
        return error;
      },
    );
    const failure = await observed;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(failure).toBe(internalError);
    expect(order.items()).toEqual(["settled:a.ts", "rejected"]);
    expect(oss.calls).toEqual(["a.ts"]);
  });
});

describe("fail-fast dispatch (part 2)", () => {
  it("returns the chronologically first error, not the queue-order first", async () => {
    // a.ts precedes b.ts in group order, but a's re-read failure lands
    // strictly after b's — Promise.allSettled reports a first (queue
    // order), while the fail-fast latch must surface the actual first failure.
    const errorB = new Error("b failed first");
    const errorA = new Error("a failed later");
    const gateA = Promise.withResolvers<undefined>();
    const base = depsFor(
      new Map(["a.ts", "b.ts"].map((p) => [p, { text: p }] as [string, { text: string }])),
      [detectorStub("oss", () => okResult([]))],
    );
    const deps = racingErrorDeps(base, gateA, { a: errorA, b: errorB, reads: createCounters() });
    await expect(
      runScan(
        {
          ...BASE_CONFIG,
          streams: ["oss"],
          concurrency: { ...SERIAL, files: 2 },
        },
        deps,
      ),
    ).rejects.toBe(errorB);
  });
});

describe("cache flush errors", () => {
  it("a failing final flush rejects the run with a safe code", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () => okResult([]));
    const cache: CacheStore = {
      get: () => undefined,
      set: () => undefined,
      flush: () => Promise.reject(new Error("EACCES denied")),
    };
    await expect(
      runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [oss], cache)),
    ).rejects.toThrow("cache-flush-failed");
  });
});

describe("cache flush errors (part 2)", () => {
  it("a primary failure wins over a flush failure; the flush still ran", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const sinkError = new Error("history write failed");
    const flushSpy = vi.fn(() => Promise.reject(new Error("disk full")));
    const oss = detectorStub("oss", () => okResult([]));
    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], {
            get: () => undefined,
            set: () => undefined,
            flush: flushSpy,
          }),
          onGroupCompleted: () => {
            throw sinkError;
          },
        },
      ),
    ).rejects.toBe(sinkError);
    expect(flushSpy).toHaveBeenCalled();
  });
});

describe("text-free persistence events", () => {
  it("the completed-group event carries no file text anywhere", async () => {
    const secret = "VERY_SECRET_FILE_CONTENT_42";
    const files = new Map([["a.ts", { text: secret }]]);
    const completed = createCollector<GroupCompleted>();
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => {
          completed.add(g);
        },
      },
    );
    expect(completed.items()).toHaveLength(1);
    const first = completed.items()[0];
    if (first === undefined) {
      throw new Error("expected one completed group");
    }
    expect(JSON.stringify(completed.items())).not.toContain(secret);
    // The event's group view carries the fingerprint, never the bytes.
    expect(first.scan.group.canonical).not.toHaveProperty("text");
    expect(first.scan.group.members[0]).not.toHaveProperty("text");
  });
});

describe("aborted groups stay pending", () => {
  it("records admitted-but-cancelled groups as skipped; undispatched groups stay absent", async () => {
    const controller = new AbortController();
    const completed = createCollector<GroupCompleted>();
    const oss = detectorStub("oss", () => {
      controller.abort();
      return okResult([]);
    });
    const files = new Map(["a.ts", "b.ts", "c.ts"].map((p) => [p, { text: p }]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
      {
        ...depsFor(files, [oss]),
        signal: controller.signal,
        onGroupCompleted: (g) => {
          completed.add(g);
        },
      },
    );
    // a checked → done; b was admitted before stop and is an explicit skip;
    // c was never dispatched and remains only in the pending count.
    expect(out.status).toBe("stopped-manual");
    expect(out.progress).toMatchObject({ done: 1, total: 3, pending: 2 });
    expect(out.files.map((f) => [f.path, f.verdict])).toEqual([
      ["a.ts", "clean"],
      ["b.ts", "skipped"],
    ]);
    expect(completed.items().map((g) => g.paths[0])).toEqual(["a.ts", "b.ts"]);
    expect(completed.items()[1]?.resumeKeys).toEqual([]);
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 1, errors: 0 });
  });
});
