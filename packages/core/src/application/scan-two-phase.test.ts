// Classifier-gate selection (spec pi-classifier-gate, spec
// scan-orchestration "Подбор групп для pi"): the gate filters eligible
// groups before Pi, never overrules a first-stage finding, and fails open.

import { describe, expect, it } from "vitest";

import type { Detector, DetectorResult, RawFindingInput } from "../index.js";
import type { PiGate, PiGateOutcome } from "./pi-gate.port.js";
import { piGateDecisionKey } from "./pi-gate.port.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["pi"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const fileItem = (path: string, text: string) => ({
  path,
  absPath: `/repo/${path}`,
  sha256: `sha-${path}`,
  sizeBytes: text.length,
  text,
});

const depsFor = (
  paths: readonly string[],
  detectors: readonly Detector[],
): ScanDeps => ({
  detectors,
  discovery: {
    list: () =>
      Promise.resolve(
        paths.map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
        })),
      ),
  },
  fileSource: {
    read: (entry) =>
      Promise.resolve({
        ok: true,
        item: fileItem(entry.path, `text of ${entry.path}`),
      } as const),
  },
  cache: {
    get: () => undefined,
    set: () => undefined,
    flush: () => Promise.resolve(),
  },
  now: () => 0,
  monotonicNow: () => 0,
});

const detectorStub = (
  id: Detector["id"],
  behavior: (path: string) => DetectorResult,
): Detector & { calls: string[] } => {
  const calls: string[] = [];
  return {
    id,
    version: `${id}@test`,
    calls,
    scan: (input) => {
      calls.push(input.item.path);
      return Promise.resolve(behavior(input.item.path));
    },
  };
};

const rawFinding = (kind: RawFindingInput["kind"]): RawFindingInput => ({
  kind,
  span: { startLine: 1, endLine: 1 },
  excerpt: "secret",
  confidence: "medium",
  detectorVersion: "oss@test",
});

/** Gate stub: a verdict per path, recording the paths it was asked about. */
const gateStub = (
  verdicts: ReadonlyMap<string, PiGateOutcome>,
  concurrency = 2,
): PiGate & { calls: string[] } => {
  const calls: string[] = [];
  return {
    version: "pi-gate@test:kev-latest:laya-questions-2",
    concurrency,
    timeoutMs: 1000,
    calls,
    classify: (input) => {
      calls.push(input.path);
      return Promise.resolve(
        verdicts.get(input.path) ?? { status: "scored", score: 1 },
      );
    },
  };
};

const scored = (score: number): PiGateOutcome => ({ status: "scored", score });

describe("classifier gate in the Pi selection", () => {
  it("keeps a clean first-stage verdict when Pi is filtered out", async () => {
    const oss = detectorStub("oss", () => ({ status: "ok", findings: [] }));
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const deps = depsFor(["a.ts"], [oss, pi]);
    const config = { ...BASE_CONFIG, streams: ["oss", "pi"] };
    const baseline = await runScan(config, deps);
    const filtered = await runScan(
      { ...config, piGate: { threshold: 0.2 } },
      {
        ...deps,
        piGate: gateStub(new Map([["a.ts", scored(0.05)]])),
      },
    );
    expect(baseline.files[0]?.verdict).toBe("clean");
    expect(filtered.files[0]).toMatchObject({
      verdict: "clean",
      piStatus: "not-selected",
    });
    expect(filtered.piCoverage?.notSelected).toBe(1);
  });

  it("cancels an in-flight classifier with the scan deadline", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const entered = Promise.withResolvers<AbortSignal | undefined>();
    const released = Promise.withResolvers<PiGateOutcome>();
    const timers: (() => void)[] = [];
    const run = runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts"], [pi]),
        deadline: { at: 100, graceMs: 0 },
        setTimer: (fn) => {
          timers.push(fn);
          return () => undefined;
        },
        piGate: {
          ...gateStub(new Map()),
          classify: (input) => {
            entered.resolve(input.signal);
            return released.promise;
          },
        },
      },
    );
    const signal = await entered.promise;
    try {
      timers[0]?.();
      expect(signal?.aborted).toBe(true);
    } finally {
      released.resolve(scored(1));
      const outcome = await run;
      expect(outcome.status).toBe("stopped-deadline");
    }
    expect(pi.calls).toEqual([]);
  });

  it("filters groups before applying the Pi cap and reports them not-selected", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([
        ["a.ts", scored(0.05)],
        ["b.ts", scored(0.9)],
      ]),
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 }, piMaxFiles: 1 },
      {
        ...depsFor(["a.ts", "b.ts"], [pi]),
        piGate: gate,
      },
    );
    expect(gate.calls).toEqual(["a.ts", "b.ts"]);
    expect(pi.calls).toEqual(["b.ts"]);
    const byPath = new Map(outcome.files.map((file) => [file.path, file]));
    expect(byPath.get("a.ts")).toMatchObject({
      piStatus: "not-selected",
      piReason: "pi-not-selected",
    });
    expect(byPath.get("a.ts")?.piSelectionReason).toBeUndefined();
    expect(byPath.get("b.ts")).toMatchObject({
      piStatus: "checked",
      piSelectionReason: "full-mode",
    });
    expect(outcome.piCoverage).toMatchObject({
      eligible: 2,
      selected: 1,
      checked: 1,
      notSelected: 1,
      errors: 0,
      technicalSkipped: 0,
    });
  });

  it("never filters a group a first stage already flagged and skips its gate call", async () => {
    const oss = detectorStub("oss", () => ({
      status: "ok",
      findings: [rawFinding("internal-domain")],
    }));
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map([["a.ts", scored(0)]]));
    const outcome = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"], piGate: { threshold: 0.2 } },
      { ...depsFor(["a.ts"], [oss, pi]), piGate: gate },
    );
    expect(gate.calls).toEqual([]);
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.files[0]).toMatchObject({
      piStatus: "checked",
      piSelectionReason: "agw-oss-finding",
    });
  });

  it("fails open: a gate error sends the group to Pi with a diagnostic", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([["a.ts", { status: "error", code: "pi-gate-error" }]]),
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      { ...depsFor(["a.ts"], [pi]), piGate: gate },
    );
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.files[0]).toMatchObject({ piStatus: "checked" });
    expect(outcome.diagnostics).toEqual([
      expect.objectContaining({
        path: "a.ts",
        detector: "pi",
        code: "pi-gate-error",
      }),
    ]);
  });

  it("sanitizes an unknown gate error code to the gate transport code", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([["a.ts", { status: "error", code: "text with content" }]]),
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      { ...depsFor(["a.ts"], [pi]), piGate: gate },
    );
    expect(outcome.diagnostics.map(({ code }) => code)).toEqual([
      "pi-gate-error",
    ]);
    expect(pi.calls).toEqual(["a.ts"]);
  });

  it("keeps the full-mode behavior when no gate is configured", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const outcome = await runScan(BASE_CONFIG, depsFor(["a.ts", "b.ts"], [pi]));
    expect(pi.calls).toEqual(["a.ts", "b.ts"]);
    expect(outcome.files.map(({ piStatus }) => piStatus)).toEqual([
      "checked",
      "checked",
    ]);
    expect(outcome.piCoverage).toMatchObject({ notSelected: 0 });
  });

  it("turns a throwing gate into a Pi call, never into a skip", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts"], [pi]),
        piGate: {
          ...gateStub(new Map()),
          classify: () => Promise.reject(new Error("transport blew up")),
        },
      },
    );
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.files[0]).toMatchObject({ piStatus: "checked" });
    expect(outcome.diagnostics.map(({ code }) => code)).toEqual([
      "pi-gate-error",
    ]);
  });

  it("classifies a dedupe group once, by its canonical path", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map([["a.ts", scored(0.9)]]));
    const base = depsFor(["a.ts", "b.ts"], [pi]);
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...base,
        piGate: gate,
        // The same content under two paths: one dedupe group, one verdict.
        fileSource: {
          read: (entry) =>
            Promise.resolve({
              ok: true,
              item: {
                ...fileItem(entry.path, "same text"),
                sha256: "same-sha",
              },
            } as const),
        },
      },
    );
    expect(gate.calls).toEqual(["a.ts"]);
    expect(pi.calls).toEqual(["a.ts"]);
    expect(outcome.piCoverage).toMatchObject({ eligible: 2, selected: 2 });
  });
});

describe("classifier gate circuit breaker (spec pi-classifier-gate)", () => {
  const gateStatus = {
    enabled: true,
    reason: "enabled",
    model: "kev-4b",
    revision: "rev-1",
    threshold: 0.2,
  } as const;

  it("three consecutive failures disable the gate for the run", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([
        ["a.ts", { status: "error", code: "pi-gate-error" }],
        ["b.ts", { status: "error", code: "pi-gate-error" }],
        ["c.ts", { status: "error", code: "pi-gate-error" }],
        ["d.ts", scored(0.05)],
      ]),
      // Serial classification keeps the failure sequence deterministic.
      1,
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts", "b.ts", "c.ts", "d.ts"], [pi]),
        piGate: gate,
        piGateStatus: gateStatus,
      },
    );
    // The breaker trips on the third failure: d.ts is never classified
    // and every group still reaches Pi (fail-open).
    expect(gate.calls).toEqual(["a.ts", "b.ts", "c.ts"]);
    expect(pi.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"]);
    expect(
      outcome.diagnostics.map(({ code, path }) => `${path}:${code}`),
    ).toEqual([
      "a.ts:pi-gate-error",
      "b.ts:pi-gate-error",
      "c.ts:pi-gate-disabled",
    ]);
    expect(outcome.piGateStatus).toEqual({
      enabled: false,
      reason: "pi-gate-disabled",
      model: "kev-4b",
      revision: "rev-1",
      threshold: 0.2,
    });
    // d.ts went to Pi unclassified — its verdict is checked, not skipped.
    expect(outcome.files.find((file) => file.path === "d.ts")).toMatchObject({
      piStatus: "checked",
    });
  });

  it("never classifies or filters a group whose re-read outlives the trip", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    let releaseReread: () => void = () => undefined;
    const delayed = new Promise<void>((resolve) => {
      releaseReread = resolve;
    });
    const calls: string[] = [];
    const gate: PiGate & { calls: string[] } = {
      version: "pi-gate@test:kev-latest:laya-questions-2",
      concurrency: 4,
      timeoutMs: 1000,
      calls,
      classify: (input) => {
        calls.push(input.path);
        if (input.path === "c.ts") {
          // The release is a macrotask: the third failure records first.
          setImmediate(releaseReread);
        }
        return Promise.resolve(
          input.path === "d.ts"
            ? scored(0.05)
            : { status: "error", code: "pi-gate-error" },
        );
      },
    };
    const base = depsFor(["a.ts", "b.ts", "c.ts", "d.ts"], [pi]);
    const reads = new Map<string, number>();
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...base,
        piGate: gate,
        piGateStatus: gateStatus,
        fileSource: {
          read: (entry, opts) => {
            const n = (reads.get(entry.path) ?? 0) + 1;
            reads.set(entry.path, n);
            return entry.path === "d.ts" && n === 2
              ? delayed.then(() => base.fileSource.read(entry, opts))
              : base.fileSource.read(entry, opts);
          },
        },
      },
    );

    // The breaker tripped on the third error while d.ts's re-read was
    // still in flight: a disabled gate never calls the service and never
    // filters a group — every file reaches Pi.
    expect([...gate.calls].sort()).toEqual(["a.ts", "b.ts", "c.ts"]);
    expect([...pi.calls].sort()).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"]);
    expect(outcome.piGateStatus?.reason).toBe("pi-gate-disabled");
    expect(outcome.files.find((file) => file.path === "d.ts")).toMatchObject({
      piStatus: "checked",
    });
  });

  it("suppresses a score that lands after the breaker tripped", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const calls: string[] = [];
    const gate: PiGate & { calls: string[] } = {
      version: "pi-gate@test:kev-latest:laya-questions-2",
      concurrency: 4,
      timeoutMs: 1000,
      calls,
      classify: (input) => {
        calls.push(input.path);
        // d.ts's verdict resolves on the next macrotask — after the
        // third failure has already latched the breaker.
        return input.path === "d.ts"
          ? new Promise((resolve) => setImmediate(() => resolve(scored(0.05))))
          : Promise.resolve({ status: "error", code: "pi-gate-error" });
      },
    };
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts", "b.ts", "c.ts", "d.ts"], [pi]),
        piGate: gate,
        piGateStatus: gateStatus,
      },
    );

    expect(gate.calls).toHaveLength(4);
    expect([...pi.calls].sort()).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"]);
    expect(outcome.files.find((file) => file.path === "d.ts")).toMatchObject({
      piStatus: "checked",
    });
    expect(outcome.piGateStatus?.reason).toBe("pi-gate-disabled");
  });

  it("emits a single pi-gate-disabled diagnostic when parallel calls fail", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map<string, PiGateOutcome>(
        ["a.ts", "b.ts", "c.ts", "d.ts"].map((path) => [
          path,
          { status: "error", code: "pi-gate-error" },
        ]),
      ),
      4,
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts", "b.ts", "c.ts", "d.ts"], [pi]),
        piGate: gate,
        piGateStatus: gateStatus,
      },
    );

    // The breaker latched once inside one concurrency window: exactly one
    // disable diagnostic; every other group reports its own error.
    expect(
      outcome.diagnostics.filter(({ code }) => code === "pi-gate-disabled"),
    ).toHaveLength(1);
    expect(
      outcome.diagnostics.filter(({ code }) => code === "pi-gate-error"),
    ).toHaveLength(3);
    expect(pi.calls).toHaveLength(4);
    expect(outcome.piGateStatus?.reason).toBe("pi-gate-disabled");
  });

  it("a success between failures resets the consecutive counter", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([
        ["a.ts", { status: "error", code: "pi-gate-error" }],
        ["b.ts", scored(0.9)],
        ["c.ts", { status: "error", code: "pi-gate-error" }],
        ["d.ts", { status: "error", code: "pi-gate-error" }],
        ["e.ts", scored(0.9)],
      ]),
      1,
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"], [pi]),
        piGate: gate,
        piGateStatus: gateStatus,
      },
    );
    expect(gate.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    expect(outcome.diagnostics.map(({ code }) => code)).not.toContain(
      "pi-gate-disabled",
    );
    expect(outcome.piGateStatus).toEqual(gateStatus);
  });

  it("reports the resolved gate status verbatim when the gate holds", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map([["a.ts", scored(0.9)]]));
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts"], [pi]),
        piGate: gate,
        piGateStatus: gateStatus,
      },
    );
    expect(outcome.piGateStatus).toEqual(gateStatus);
  });

  it("carries no gate status when the caller never resolved one", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const outcome = await runScan(BASE_CONFIG, depsFor(["a.ts"], [pi]));
    expect(outcome.piGateStatus).toBeUndefined();
  });
});

describe("classifier gate decision cache (spec pi-classifier-gate)", () => {
  const GATE_VERSION = "pi-gate@test:kev-latest:laya-questions-2";

  /** Memory decision store sharing its Map with the test. */
  const decisionStore = () => {
    const data = new Map<string, number>();
    return {
      data,
      store: {
        get: (key: string) => data.get(key),
        set: (key: string, score: number) => {
          data.set(key, score);
        },
        flush: () => Promise.resolve(),
      },
    };
  };

  it("serves a cached score without calling the gate or re-reading", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map());
    const { store } = decisionStore();
    store.set(
      piGateDecisionKey("sha-a.ts", { threshold: 0.2 }, GATE_VERSION),
      0.05,
    );
    let reads = 0;
    const base = depsFor(["a.ts"], [pi]);
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...base,
        piGate: gate,
        piGateDecisions: store,
        fileSource: {
          read: (entry, opts) => {
            reads += 1;
            return base.fileSource.read(entry, opts);
          },
        },
      },
    );
    // The read phase saw the file once; the cached verdict means the gate
    // stage never re-read it and never called the service.
    expect(reads).toBe(1);
    expect(gate.calls).toEqual([]);
    expect(pi.calls).toEqual([]);
    expect(outcome.files[0]).toMatchObject({
      piStatus: "not-selected",
      piReason: "pi-not-selected",
    });
  });

  it("persists a fresh score so a second run skips the service", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map([["a.ts", scored(0.05)]]));
    const { store } = decisionStore();
    const config = { ...BASE_CONFIG, piGate: { threshold: 0.2 } };
    const deps = {
      ...depsFor(["a.ts"], [pi]),
      piGate: gate,
      piGateDecisions: store,
    };

    await runScan(config, deps);
    expect(gate.calls).toEqual(["a.ts"]);
    await runScan(config, deps);
    // The second run classified nothing — the stored verdict filtered it.
    expect(gate.calls).toEqual(["a.ts"]);
    expect(pi.calls).toEqual([]);
  });

  it("never caches a failure outcome", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([["a.ts", { status: "error", code: "pi-gate-error" }]]),
    );
    const { data, store } = decisionStore();
    const config = { ...BASE_CONFIG, piGate: { threshold: 0.2 } };
    const deps = {
      ...depsFor(["a.ts"], [pi]),
      piGate: gate,
      piGateDecisions: store,
    };

    await runScan(config, deps);
    await runScan(config, deps);
    expect(gate.calls).toEqual(["a.ts", "a.ts"]);
    expect(data.size).toBe(0);
  });

  it("writes nothing for the groups the breaker left unclassified", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map([
        ["a.ts", { status: "error", code: "pi-gate-error" }],
        ["b.ts", { status: "error", code: "pi-gate-error" }],
        ["c.ts", { status: "error", code: "pi-gate-error" }],
        ["d.ts", scored(0.05)],
      ]),
      1,
    );
    const { data, store } = decisionStore();
    await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts", "b.ts", "c.ts", "d.ts"], [pi]),
        piGate: gate,
        piGateDecisions: store,
      },
    );
    expect(data.size).toBe(0);
  });

  it("misses a score stored under another gate identity", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map([["a.ts", scored(0.05)]]));
    const { store } = decisionStore();
    store.set(
      piGateDecisionKey(
        "sha-a.ts",
        { threshold: 0.2, url: "http://127.0.0.1:1" },
        GATE_VERSION,
      ),
      0.05,
    );
    const outcome = await runScan(
      {
        ...BASE_CONFIG,
        piGate: { threshold: 0.2, url: "http://127.0.0.1:2" },
      },
      {
        ...depsFor(["a.ts"], [pi]),
        piGate: gate,
        piGateDecisions: store,
      },
    );
    expect(gate.calls).toEqual(["a.ts"]);
    expect(outcome.files[0]).toMatchObject({ piStatus: "not-selected" });
  });

  it.each([{ cacheEnabled: false }, { reveal: true }])(
    "bypasses the store under %o",
    async (patch) => {
      const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
      const gate = gateStub(new Map([["a.ts", scored(0.05)]]));
      const { data, store } = decisionStore();
      store.set(
        piGateDecisionKey("sha-a.ts", { threshold: 0.2 }, GATE_VERSION),
        0.05,
      );
      await runScan(
        { ...BASE_CONFIG, ...patch, piGate: { threshold: 0.2 } },
        {
          ...depsFor(["a.ts"], [pi]),
          piGate: gate,
          piGateDecisions: store,
        },
      );
      // The substituted null store neither reads nor writes.
      expect(gate.calls).toEqual(["a.ts"]);
      expect(data.size).toBe(1);
    },
  );
});

describe("classifier gate usage accounting (spec pi-classifier-gate)", () => {
  const withUsage = (score: number, input: number, output: number) => ({
    status: "scored" as const,
    score,
    usage: { input, output },
  });

  it("sums calls and tokens over live classifications only", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(
      new Map<string, PiGateOutcome>([
        ["a.ts", withUsage(0.9, 100, 2)],
        ["b.ts", withUsage(0.1, 80, 2)],
        ["c.ts", { status: "error", code: "pi-gate-error" }],
      ]),
      1,
    );
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      { ...depsFor(["a.ts", "b.ts", "c.ts"], [pi]), piGate: gate },
    );
    // Three live calls — the error counts as a call but carries no tokens.
    expect(outcome.piGateUsage).toEqual({ calls: 3, input: 180, output: 4 });
    // The gate's tokens stay out of the Pi-only usage block: a.ts and
    // c.ts reached Pi, b.ts was filtered.
    expect(outcome.usage.piTokens).toEqual({ input: 0, output: 0 });
    expect(outcome.usage.piCalls).toBe(2);
  });

  it("does not count a cached verdict as a gate call", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map([["b.ts", withUsage(0.9, 40, 1)]]));
    const store = {
      get: (key: string) =>
        key ===
        piGateDecisionKey(
          "sha-a.ts",
          { threshold: 0.2 },
          "pi-gate@test:kev-latest:laya-questions-2",
        )
          ? 0.05
          : undefined,
      set: () => undefined,
      flush: () => Promise.resolve(),
    };
    const outcome = await runScan(
      { ...BASE_CONFIG, piGate: { threshold: 0.2 } },
      {
        ...depsFor(["a.ts", "b.ts"], [pi]),
        piGate: gate,
        piGateDecisions: store,
      },
    );
    // a.ts answered from the store — only b.ts was a live call.
    expect(outcome.piGateUsage).toEqual({ calls: 1, input: 40, output: 1 });
  });

  it("reports zero usage when the gate ran but classified nothing", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const gate = gateStub(new Map());
    const outcome = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"], piGate: { threshold: 0.2 } },
      {
        ...depsFor(
          ["a.ts"],
          [
            detectorStub("oss", () => ({
              status: "ok",
              findings: [rawFinding("internal-domain")],
            })),
            pi,
          ],
        ),
        piGate: gate,
      },
    );
    // The first-stage finding forces Pi — the gate never got a call.
    expect(gate.calls).toEqual([]);
    expect(outcome.piGateUsage).toEqual({ calls: 0, input: 0, output: 0 });
  });

  it("carries no gate usage without a gate", async () => {
    const pi = detectorStub("pi", () => ({ status: "ok", findings: [] }));
    const outcome = await runScan(BASE_CONFIG, depsFor(["a.ts"], [pi]));
    expect(outcome.piGateUsage).toBeUndefined();
  });
});
