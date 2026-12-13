import { describe, expect, it } from "vitest";

import type { Detector, DetectorInput } from "../index.js";
import { fuseFindings } from "./fusion.service.js";
import {
  BASE_CONFIG,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
  SERIAL,
  sixFiles,
} from "./scan-orchestrator.fixture.js";
import type { GroupCompleted, ScanConfig } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

describe("runScan progress, stop and resume", () => {
  it("resume: persisted keys skip the detector, still count as done/checked", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
      ["c.ts", { text: "c" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const completed: GroupCompleted[] = [];
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: { completed: new Map([["a.ts|oss", { findings: [] }]]) },
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect([...oss.calls].sort()).toEqual(["b.ts", "c.ts"]);
    expect(out.status).toBe("completed");
    expect(out.progress).toMatchObject({ done: 3, total: 3, pending: 0 });
    expect(out.coverage.oss).toEqual({ checked: 3, skipped: 0, errors: 0 });
    // A stored empty result is confirmed-clean evidence for a.ts.
    expect(out.files.find((f) => f.path === "a.ts")?.verdict).toBe("clean");
    expect(out.findings.flatMap((f) => f.paths).sort()).toEqual([
      "b.ts",
      "c.ts",
    ]);
    // Nothing new to persist for the resumed group → no completion event.
    expect(completed.map((g) => g.paths[0]).sort()).toEqual(["b.ts", "c.ts"]);
    expect(completed.flatMap((g) => g.resumeKeys).sort()).toEqual([
      "b.ts|oss",
      "c.ts|oss",
    ]);
  });

  it("onGroupCompleted carries the dedupe group, its findings and resume keys", async () => {
    const files = new Map([
      ["a/x.ts", { text: "same", sha: "dupsha" }],
      ["b/y.ts", { text: "same", sha: "dupsha" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const agw = detectorStub("agw", () => ({
      status: "error",
      code: "agw-http-failed",
    }));
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw"] },
      {
        ...depsFor(files, [oss, agw]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed).toHaveLength(1);
    const group = completed[0];
    expect(group?.sha256).toBe("dupsha");
    expect(group?.paths).toEqual(["a/x.ts", "b/y.ts"]);
    expect(group?.scan.findings.map((f) => f.paths)).toEqual([
      ["a/x.ts", "b/y.ts"],
    ]);
    // An errored stream is not final: it is retried on resume.
    expect(group?.resumeKeys).toEqual(["dupsha|oss"]);
    expect(group?.scan.perStream.get("agw")).toBe("error");
  });

  it("persists each no-Pi group before the remaining scan finishes", async () => {
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let notifySecondStarted!: () => void;
    const secondStarted = new Promise<void>((resolve) => {
      notifySecondStarted = resolve;
    });
    let notifyFirstCompleted!: () => void;
    const firstCompleted = new Promise<void>((resolve) => {
      notifyFirstCompleted = resolve;
    });
    let secondIsScanning = false;
    const oss = detectorStub("oss", async ({ item }) => {
      if (item.path === "b.ts") {
        secondIsScanning = true;
        notifySecondStarted();
        await secondGate;
      }
      return okResult([]);
    });
    const completed: GroupCompleted[] = [];
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { files: 2, agw: 1, pi: 1, oss: 2 },
      },
      {
        ...depsFor(
          new Map([
            ["a.ts", { text: "first" }],
            ["b.ts", { text: "second" }],
          ]),
          [oss],
        ),
        onGroupCompleted: (group) => {
          completed.push(group);
          if (group.paths[0] === "a.ts") notifyFirstCompleted();
        },
      },
    );
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const bothObservedBeforeRelease = await Promise.race([
      Promise.all([secondStarted, firstCompleted]).then(() => true),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), 2000);
      }),
    ]);
    if (timeout !== undefined) clearTimeout(timeout);
    releaseSecond();
    const out = await running;

    expect(bothObservedBeforeRelease).toBe(true);
    expect(secondIsScanning).toBe(true);
    expect(out.status).toBe("completed");
    expect(completed.map((group) => group.paths[0]).sort()).toEqual([
      "a.ts",
      "b.ts",
    ]);
    expect(completed).toHaveLength(2);
  });

  it("emits a group-completed event for an all-skipped group (no resume keys)", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const completed: GroupCompleted[] = [];
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      { ...depsFor(files, [pi]), onGroupCompleted: (g) => completed.push(g) },
    );
    // files[] lists the file — findings.db needs the matching row, so
    // the group emits even though no stream reached checked.
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
    expect(completed).toHaveLength(1);
    expect(completed[0]?.paths).toEqual(["a.ts"]);
    // Nothing is final: skipped streams persist no resumeKey, so a
    // resume retries them instead of trusting the skip.
    expect(completed[0]?.resumeKeys).toEqual([]);
    expect(completed[0]?.scan.perStream.get("pi")).toBe("skipped");
  });

  it("a skipped stream persists no resume key — resume re-runs it", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...depsFor(files, [
          detectorStub("pi", () => ({
            status: "skipped",
            reason: "pi-file-too-large",
          })),
        ]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed).toHaveLength(1);
    const keys = new Set(completed.flatMap((g) => g.resumeKeys));
    expect(keys.size).toBe(0);

    const pi = detectorStub("pi", () => okResult([]));
    const second = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      { ...depsFor(files, [pi]), resume: { completed: new Map() } },
    );
    // The skipped stream was never persisted as done → the detector is
    // invoked again and the verdict converges to its real outcome.
    expect(pi.calls).toEqual(["a.ts"]);
    expect(second.files[0]?.verdict).toBe("clean");
  });

  it("stopped run + resume == one continuous run (fused findings identical)", async () => {
    const make = () => [
      detectorStub("oss", (input) =>
        okResult([
          rawFinding("internal-domain", 1, "oss@test"),
          ...(input.item.path < "d"
            ? [rawFinding("credential-secret", 7, "oss@test")]
            : []),
        ]),
      ),
      detectorStub("agw", () =>
        okResult([rawFinding("internal-domain", 1, "agw@test")]),
      ),
    ];
    const config: ScanConfig = {
      ...BASE_CONFIG,
      streams: ["oss", "agw"],
      concurrency: SERIAL,
    };
    const continuous = await runScan(config, depsFor(sixFiles(), make()));
    expect(continuous.status).toBe("completed");

    // Night one: the first detector call trips the stop.
    const controller = new AbortController();
    const firstRunEvents: GroupCompleted[] = [];
    const nightOne = make();
    const tripping: Detector[] = nightOne.map((d) => ({
      ...d,
      scan: (input: DetectorInput) => {
        controller.abort();
        return d.scan(input);
      },
    }));
    const first = await runScan(config, {
      ...depsFor(sixFiles(), tripping),
      signal: controller.signal,
      onGroupCompleted: (g) => firstRunEvents.push(g),
    });
    expect(first.status).toBe("stopped-manual");
    expect(first.progress.pending).toBeGreaterThan(0);
    // The trip aborts inside a's first stream call. That checked OSS result
    // is durable; other admitted groups are explicit skips without keys.
    expect(firstRunEvents.flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss"]);
    expect(
      firstRunEvents
        .filter((group) =>
          [...group.scan.perStream.values()].every(
            (status) => status === "skipped",
          ),
        )
        .every((group) => group.resumeKeys.length === 0),
    ).toBe(true);

    // Night two: resume with the persisted results; only the rest is
    // scanned — each key carries the stored findings of its stream.
    const nightTwo = make();
    const stored = new Map(
      firstRunEvents.flatMap((g) =>
        g.resumeKeys.map((key) => [key, { findings: g.scan.findings }]),
      ),
    );
    const secondRunEvents: GroupCompleted[] = [];
    const second = await runScan(config, {
      ...depsFor(sixFiles(), nightTwo),
      resume: { completed: stored },
      onGroupCompleted: (g) => secondRunEvents.push(g),
    });
    expect(second.status).toBe("completed");
    // oss re-scans everything except the persisted a.ts; agw persisted
    // nothing in night one, so it legitimately scans all six files.
    const [ossCalls, agwCalls] = nightTwo.map((d) => [...d.calls].sort());
    expect(ossCalls).toEqual(["b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
    expect(agwCalls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
    expect(second.progress).toMatchObject({ done: 6, total: 6, pending: 0 });

    // History = union of per-group findings from both nights → fusion.
    const merged = fuseFindings(
      [...firstRunEvents, ...secondRunEvents].flatMap((g) => g.scan.findings),
    );
    expect(merged).toEqual(continuous.findings);
    // Incomplete groups emit explicit skipped rows in night one but no
    // resume keys; they are scanned again in night two. a.ts emits OSS
    // coverage first and AGW coverage after resume.
    expect(secondRunEvents.map((g) => g.paths[0]).sort()).toEqual([
      "a.ts",
      "b.ts",
      "c.ts",
      "d.ts",
      "e.ts",
      "f.ts",
    ]);
  });

  it("ossTools subset: 'sha|oss:fio' resumes the fio-only stream, 'sha|oss' does not", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
    ]);
    const subsetConfig: ScanConfig = {
      ...BASE_CONFIG,
      streams: ["oss"],
      ossTools: ["fio"],
    };
    // A persisted subset key matches the same subset stream.
    const resumed = detectorStub("oss", () => okResult([]));
    await runScan(subsetConfig, {
      ...depsFor(files, [resumed]),
      resume: { completed: new Map([["a.ts|oss:fio", { findings: [] }]]) },
    });
    expect(resumed.calls).toEqual(["b.ts"]);
    // Union semantics: a historical full-coverage 'sha|oss' key never
    // satisfies a subset stream — the stream re-runs its own key.
    const full = detectorStub("oss", () => okResult([]));
    await runScan(subsetConfig, {
      ...depsFor(files, [full]),
      resume: {
        completed: new Map([
          ["a.ts|oss", { findings: [] }],
          ["b.ts|oss", { findings: [] }],
        ]),
      },
    });
    expect([...full.calls].sort()).toEqual(["a.ts", "b.ts"]);
  });
});
