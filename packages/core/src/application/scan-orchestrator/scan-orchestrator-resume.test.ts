import { describe, expect, it } from "vitest";

import type { Detector, DetectorInput } from "../../index.js";
import { fuseFindings } from "../fusion-mask/fusion.service.js";
import { createStateCell } from "../shared/state-cell.js";
import {
  BASE_CONFIG,
  type Collector,
  createCollector,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
  SERIAL,
  sixFiles,
} from "./scan-orchestrator.fixture.js";
import type { GroupCompleted, ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

const expectResumedRun = (
  out: Awaited<ReturnType<typeof runScan>>,
  completed: Collector<GroupCompleted>,
): void => {
  expect(out.status).toBe("completed");
  expect(out.progress).toMatchObject({ done: 3, total: 3, pending: 0 });
  expect(out.coverage.oss).toEqual({ checked: 3, skipped: 0, errors: 0 });
  // A stored empty result is confirmed-clean evidence for a.ts.
  expect(out.files.find((f) => f.path === "a.ts")?.verdict).toBe("clean");
  expect(out.findings.flatMap((f) => f.paths).toSorted()).toEqual(["b.ts", "c.ts"]);
  // Nothing new to persist for the resumed group → no completion event.
  expect(
    completed
      .items()
      .map((g) => g.paths[0])
      .toSorted(),
  ).toEqual(["b.ts", "c.ts"]);
  expect(
    completed
      .items()
      .flatMap((g) => g.resumeKeys)
      .toSorted(),
  ).toEqual(["b.ts|oss", "c.ts|oss"]);
};

const resumedRunTest = async (): Promise<void> => {
  const files = new Map([
    ["a.ts", { text: "a" }],
    ["b.ts", { text: "b" }],
    ["c.ts", { text: "c" }],
  ]);
  const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
  const completed = createCollector<GroupCompleted>();
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...depsFor(files, [oss]),
      resume: { completed: new Map([["a.ts|oss", { findings: [] }]]) },
      onGroupCompleted: (g) => {
        completed.add(g);
      },
    },
  );
  expect([...oss.calls].toSorted()).toEqual(["b.ts", "c.ts"]);
  expectResumedRun(out, completed);
};

describe("runScan progress, stop and resume", () => {
  it("resume: persisted keys skip the detector, still count as done/checked", resumedRunTest);
});

const completionPayloadTest = async (): Promise<void> => {
  const files = new Map([
    ["a/x.ts", { text: "same", sha: "dupsha" }],
    ["b/y.ts", { text: "same", sha: "dupsha" }],
  ]);
  const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
  const agw = detectorStub("agw", () => ({
    status: "error",
    code: "agw-http-failed",
  }));
  const completed = createCollector<GroupCompleted>();
  await runScan(
    { ...BASE_CONFIG, streams: ["oss", "agw"] },
    {
      ...depsFor(files, [oss, agw]),
      onGroupCompleted: (g) => {
        completed.add(g);
      },
    },
  );
  expect(completed.items()).toHaveLength(1);
  const group = completed.items()[0];
  expect(group?.sha256).toBe("dupsha");
  expect(group?.paths).toEqual(["a/x.ts", "b/y.ts"]);
  expect(group?.scan.findings.map((f) => f.paths)).toEqual([["a/x.ts", "b/y.ts"]]);
  // An errored stream is not final: it is retried on resume.
  expect(group?.resumeKeys).toEqual(["dupsha|oss"]);
  expect(group?.scan.perStream.get("agw")).toBe("error");
};

describe("runScan progress, stop and resume (part 2)", () => {
  it(
    "onGroupCompleted carries the dedupe group, its findings and resume keys",
    completionPayloadTest,
  );
});

interface EarlyRun {
  readonly secondGate: PromiseWithResolvers<undefined>;
  readonly secondStarted: PromiseWithResolvers<undefined>;
  readonly firstCompleted: PromiseWithResolvers<undefined>;
  readonly secondIsScanning: ReturnType<typeof createStateCell<boolean>>;
  readonly completed: Collector<GroupCompleted>;
  readonly running: ReturnType<typeof runScan>;
}

const earlyOss = (
  secondGate: PromiseWithResolvers<undefined>,
  secondStarted: PromiseWithResolvers<undefined>,
  secondIsScanning: ReturnType<typeof createStateCell<boolean>>,
): ReturnType<typeof detectorStub> =>
  detectorStub("oss", async ({ item }) => {
    if (item.path === "b.ts") {
      secondIsScanning.set(true);
      secondStarted.resolve(undefined);
      await secondGate.promise;
    }
    return okResult([]);
  });

const earlyDeps = (
  oss: ReturnType<typeof detectorStub>,
  completed: Collector<GroupCompleted>,
  firstCompleted: PromiseWithResolvers<undefined>,
): ScanDeps => ({
  ...depsFor(
    new Map([
      ["a.ts", { text: "first" }],
      ["b.ts", { text: "second" }],
    ]),
    [oss],
  ),
  onGroupCompleted: (group) => {
    completed.add(group);
    if (group.paths[0] === "a.ts") firstCompleted.resolve(undefined);
  },
});

const startEarlyRun = (): EarlyRun => {
  const secondGate = Promise.withResolvers<undefined>();
  const secondStarted = Promise.withResolvers<undefined>();
  const firstCompleted = Promise.withResolvers<undefined>();
  const secondIsScanning = createStateCell(false);
  const oss = earlyOss(secondGate, secondStarted, secondIsScanning);
  const completed = createCollector<GroupCompleted>();
  const running = runScan(
    {
      ...BASE_CONFIG,
      streams: ["oss"],
      concurrency: { files: 2, agw: 1, pi: 1, oss: 2 },
    },
    earlyDeps(oss, completed, firstCompleted),
  );
  return { secondGate, secondStarted, firstCompleted, secondIsScanning, completed, running };
};

const earlyPersistenceTest = async (): Promise<void> => {
  const { secondGate, secondStarted, firstCompleted, secondIsScanning, completed, running } =
    startEarlyRun();
  const timeoutHandle = createStateCell<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bothObservedBeforeRelease = await Promise.race([
    Promise.all([secondStarted.promise, firstCompleted.promise]).then(() => true),
    new Promise<boolean>((resolve) => {
      timeoutHandle.set(
        setTimeout(() => {
          resolve(false);
        }, 2000),
      );
    }),
  ]);
  const timeout = timeoutHandle.get();
  if (timeout !== undefined) clearTimeout(timeout);
  secondGate.resolve(undefined);
  const out = await running;

  expect(bothObservedBeforeRelease).toBe(true);
  expect(secondIsScanning.get()).toBe(true);
  expect(out.status).toBe("completed");
  expect(
    completed
      .items()
      .map((group) => group.paths[0])
      .toSorted(),
  ).toEqual(["a.ts", "b.ts"]);
  expect(completed.items()).toHaveLength(2);
};

const pinnedPi = (scan: Parameters<typeof detectorStub>[1]): Detector => ({
  ...detectorStub("pi", scan),
  piReviewProvenance: {
    providerId: "pi-provider",
    modelId: "pi-model",
    modelRevision: "rev-1",
    routeFingerprint: "route-1",
    detectorVersion: "pi@test",
    contractVersion: "pi-review-v1",
  },
});

it.each([true, false])(
  "commits Pi before the final call returns (with OSS: %s)",
  async (withOss) => {
    const events = createCollector<GroupCompleted>();
    const beforeFinish = createStateCell<readonly GroupCompleted[]>([]);
    // Serial Pi admits two groups. The last call cannot start before earlier groups have settled.
    const files = sixFiles();
    const pi = pinnedPi(({ item }) => {
      if (item.path === "f.ts") beforeFinish.set([...events.items()]);
      return okResult([rawFinding("internal-domain", 1, "pi@test")]);
    });
    const oss = detectorStub("oss", () => okResult([]));
    const detectors = withOss ? [oss, pi] : [pi];
    await runScan(
      { ...BASE_CONFIG, streams: detectors.map((detector) => detector.id), concurrency: SERIAL },
      { ...depsFor(files, detectors), onGroupCompleted: events.add },
    );
    const early = beforeFinish.get();
    const saved = early.find((event) => event.resumeKeys.includes("a.ts|pi"));
    expect(saved?.scan.piStatus).toBe("checked");
    expect(saved?.scan.findings).toHaveLength(1);
    if (withOss) {
      expect(saved?.scan.perStream.get("oss")).toBe("checked");
      expect(early.find((event) => event.paths[0] === "f.ts")?.scan.perStream.get("pi")).toBe(
        "skipped",
      );
    }
    expect(events.items().filter((event) => event.scan.piStatus === "checked")).toHaveLength(
      files.size,
    );
  },
);

describe("runScan progress, stop and resume (part 3)", () => {
  it("persists each no-Pi group before the remaining scan finishes", earlyPersistenceTest);
});

const allSkippedEventTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "x" }]]);
  const pi = detectorStub("pi", () => ({
    status: "skipped",
    reason: "pi-file-too-large",
  }));
  const completed = createCollector<GroupCompleted>();
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["pi"] },
    {
      ...depsFor(files, [pi]),
      onGroupCompleted: (g) => {
        completed.add(g);
      },
    },
  );
  // files[] lists the file — findings.db needs the matching row, so
  // the group emits even though no stream reached checked.
  expect(out.files[0]).toMatchObject({
    verdict: "skipped",
    reason: "detector-skip",
  });
  expect(completed.items()).toHaveLength(1);
  expect(completed.items()[0]?.paths).toEqual(["a.ts"]);
  // Nothing is final: skipped streams persist no resumeKey, so a
  // resume retries them instead of trusting the skip.
  expect(completed.items()[0]?.resumeKeys).toEqual([]);
  expect(completed.items()[0]?.scan.perStream.get("pi")).toBe("skipped");
};

describe("runScan progress, stop and resume (part 4)", () => {
  it(
    "emits a group-completed event for an all-skipped group (no resume keys)",
    allSkippedEventTest,
  );
});

const skippedStreamResumeTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "x" }]]);
  const completed = createCollector<GroupCompleted>();
  await runScan(
    { ...BASE_CONFIG, streams: ["pi"] },
    {
      ...depsFor(files, [
        detectorStub("pi", () => ({
          status: "skipped",
          reason: "pi-file-too-large",
        })),
      ]),
      onGroupCompleted: (g) => {
        completed.add(g);
      },
    },
  );
  expect(completed.items()).toHaveLength(1);
  const keys = new Set(completed.items().flatMap((g) => g.resumeKeys));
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
};

describe("runScan progress, stop and resume (part 5)", () => {
  it("a skipped stream persists no resume key — resume re-runs it", skippedStreamResumeTest);
});

const makeDetectors = (): readonly ReturnType<typeof detectorStub>[] => [
  detectorStub("oss", (input) =>
    okResult([
      rawFinding("internal-domain", 1, "oss@test"),
      ...(input.item.path < "d" ? [rawFinding("credential-secret", 7, "oss@test")] : []),
    ]),
  ),
  detectorStub("agw", () => okResult([rawFinding("internal-domain", 1, "agw@test")])),
];

const RESUME_CONFIG: ScanConfig = {
  ...BASE_CONFIG,
  streams: ["oss", "agw"],
  concurrency: SERIAL,
};

interface StoppedNight {
  readonly first: Awaited<ReturnType<typeof runScan>>;
  readonly events: Collector<GroupCompleted>;
}

const runStoppedNight = async (): Promise<StoppedNight> => {
  const controller = new AbortController();
  const events = createCollector<GroupCompleted>();
  const tripping: Detector[] = makeDetectors().map((d) => ({
    ...d,
    scan: (input: DetectorInput) => {
      controller.abort();
      return d.scan(input);
    },
  }));
  const first = await runScan(RESUME_CONFIG, {
    ...depsFor(sixFiles(), tripping),
    signal: controller.signal,
    onGroupCompleted: (g) => {
      events.add(g);
    },
  });
  return { first, events };
};

const runResumedNight = async (
  firstEvents: readonly GroupCompleted[],
): Promise<{
  readonly second: Awaited<ReturnType<typeof runScan>>;
  readonly nightTwo: readonly ReturnType<typeof detectorStub>[];
  readonly events: Collector<GroupCompleted>;
}> => {
  const nightTwo = makeDetectors();
  const stored = new Map(
    firstEvents.flatMap((g) => g.resumeKeys.map((key) => [key, { findings: g.scan.findings }])),
  );
  const events = createCollector<GroupCompleted>();
  const second = await runScan(RESUME_CONFIG, {
    ...depsFor(sixFiles(), nightTwo),
    resume: { completed: stored },
    onGroupCompleted: (g) => {
      events.add(g);
    },
  });
  return { second, nightTwo, events };
};

const stoppedThenResumedTest = async (): Promise<void> => {
  const continuous = await runScan(RESUME_CONFIG, depsFor(sixFiles(), makeDetectors()));
  expect(continuous.status).toBe("completed");

  // Night one: the first detector call trips the stop.
  const { first, events: firstEvents } = await runStoppedNight();
  expect(first.status).toBe("stopped-manual");
  expect(first.progress.pending).toBeGreaterThan(0);
  // The trip aborts inside a's first stream call. That checked OSS result
  // is durable; other admitted groups are explicit skips without keys.
  expect(firstEvents.items().flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss"]);
  expect(
    firstEvents
      .items()
      .filter((group) => [...group.scan.perStream.values()].every((status) => status === "skipped"))
      .every((group) => group.resumeKeys.length === 0),
  ).toBe(true);

  // Night two: resume with the persisted results; only the rest is
  // scanned — each key carries the stored findings of its stream.
  const { second, nightTwo, events: secondEvents } = await runResumedNight(firstEvents.items());
  expect(second.status).toBe("completed");
  // oss re-scans everything except the persisted a.ts; agw persisted
  // nothing in night one, so it legitimately scans all six files.
  const [ossCalls, agwCalls] = nightTwo.map((d) => [...d.calls].toSorted());
  expect(ossCalls).toEqual(["b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
  expect(agwCalls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
  expect(second.progress).toMatchObject({ done: 6, total: 6, pending: 0 });

  // History = union of per-group findings from both nights → fusion.
  const merged = fuseFindings(
    [...firstEvents.items(), ...secondEvents.items()].flatMap((g) => g.scan.findings),
  );
  expect(merged).toEqual(continuous.findings);
  // Incomplete groups emit explicit skipped rows in night one but no
  // resume keys; they are scanned again in night two. a.ts emits OSS
  // coverage first and AGW coverage after resume.
  expect(
    secondEvents
      .items()
      .map((g) => g.paths[0])
      .toSorted(),
  ).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
};

describe("runScan progress, stop and resume (part 6)", () => {
  it(
    "stopped run + resume == one continuous run (fused findings identical)",
    stoppedThenResumedTest,
  );
});

const ossSubsetResumeTest = async (): Promise<void> => {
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
  expect([...full.calls].toSorted()).toEqual(["a.ts", "b.ts"]);
};

describe("runScan progress, stop and resume (part 7)", () => {
  it(
    "ossTools subset: 'sha|oss:fio' resumes the fio-only stream, 'sha|oss' does not",
    ossSubsetResumeTest,
  );
});
