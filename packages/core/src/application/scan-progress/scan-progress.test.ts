import { describe, expect, it } from "vitest";

import { OSS_TOOLS } from "../../domain/baseline/finding-kind.js";
import { sumCoverage } from "../safe-diagnostic/scan-aggregation.js";
import type { DedupeGroup, GroupScan, StreamStatus } from "../scan-stream-control/scan-types.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";
import { createProgressTracker, resumeKey, streamKeyOf } from "./scan-progress.js";
import { newResumeKeys } from "./scan-resume-keys.js";
import { createStopController, statusOf } from "./scan-stop-controller.js";

const group = (path: string, sha256 = path): DedupeGroup => ({
  canonical: {
    path,
    absPath: `/repo/${path}`,
    mode: 0o10_0644,
    sha256,
    sizeBytes: 1,
  },
  members: [
    {
      path,
      absPath: `/repo/${path}`,
      mode: 0o10_0644,
      sha256,
      sizeBytes: 1,
    },
  ],
  paths: [path],
});

const groupScan = (g: DedupeGroup, perStream: GroupScan["perStream"]): GroupScan => ({
  group: g,
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream,
});

const statusScan = (path: string, oss: StreamStatus, pi: StreamStatus): GroupScan =>
  groupScan(
    group(path),
    new Map([
      ["oss", oss],
      ["pi", pi],
    ]),
  );

const PSEUDO_GROUP: DedupeGroup = {
  ...group("big.bin", ""),
  skippedReason: "size",
};

const PINNED_PI = {
  providerId: "gateway",
  modelId: "model-a",
  modelRevision: "release-42",
  routeFingerprint: "route-42",
  detectorVersion: "pi@test",
  contractVersion: "pi-review-v1",
} as const;

const snapshotsCell = (): {
  readonly add: (value: { readonly done: number; readonly pending: number }) => void;
  readonly items: () => readonly { readonly done: number; readonly pending: number }[];
} => {
  const cell = createStateCell<readonly { readonly done: number; readonly pending: number }[]>([]);
  return {
    add: (value) => {
      cell.set([...cell.get(), value]);
    },
    items: () => cell.get(),
  };
};

describe("streamKeyOf", () => {
  it("passes non-oss streams through by detector id (custom ids included)", () => {
    expect(streamKeyOf("agw")).toBe("agw");
    expect(streamKeyOf("pi")).toBe("pi");
    expect(streamKeyOf("extcheck", ["fio"])).toBe("extcheck");
  });

  it("collapses the full oss tool set — absent or explicit — to bare 'oss'", () => {
    expect(streamKeyOf("oss")).toBe("oss");
    expect(streamKeyOf("oss", OSS_TOOLS)).toBe("oss");
    expect(streamKeyOf("oss", ["fio", "gitleaks"])).toBe("oss");
    expect(streamKeyOf("oss", ["gitleaks", "fio", "gitleaks"])).toBe("oss");
  });

  it("keys a proper subset as 'oss:' + sorted tools", () => {
    expect(streamKeyOf("oss", ["fio"])).toBe("oss:fio");
    expect(streamKeyOf("oss", ["gitleaks"])).toBe("oss:gitleaks");
  });

  it("an empty subset never aliases full coverage", () => {
    expect(streamKeyOf("oss", [])).not.toBe("oss");
    expect(streamKeyOf("oss", [])).toBe("oss:");
  });

  it("does not mutate the tools array it is given", () => {
    const tools = Object.freeze(["fio", "gitleaks"] as const);
    expect(streamKeyOf("oss", tools)).toBe("oss");
    expect([...tools]).toEqual(["fio", "gitleaks"]);
  });
});

describe("resumeKey", () => {
  it("content groups key by sha256, pseudo-groups by path", () => {
    expect(resumeKey(group("a.ts", "abc"), "oss")).toBe("abc|oss");
    expect(resumeKey(PSEUDO_GROUP, "oss")).toBe("path:big.bin|oss");
  });

  it("carries a subset stream key verbatim ('<sha>|<streamKey>')", () => {
    expect(resumeKey(group("a.ts", "abc"), "oss:fio")).toBe("abc|oss:fio");
    expect(resumeKey(PSEUDO_GROUP, "oss:gitleaks")).toBe("path:big.bin|oss:gitleaks");
  });
});

const newResumeKeysTest = (): void => {
  const scan = groupScan(
    group("a.ts", "abc"),
    new Map([
      ["oss", "checked"],
      ["pi", "checked"],
      ["agw", "skipped"],
    ]),
  );
  // Historical form: no ossTools → bare 'oss'.
  expect(newResumeKeys({ scan, piProvenance: PINNED_PI })).toEqual(["abc|oss", "abc|pi"]);
  expect(newResumeKeys({ scan, ossTools: ["fio"], piProvenance: PINNED_PI })).toEqual([
    "abc|oss:fio",
    "abc|pi",
  ]);
  // The resumed filter sees the keyed form.
  expect(
    newResumeKeys({
      scan,
      resumed: new Map([["abc|oss:fio", { findings: [] }]]),
      ossTools: ["fio"],
      piProvenance: PINNED_PI,
    }),
  ).toEqual(["abc|pi"]);
};

describe("newResumeKeys", () => {
  it("keys checked streams via streamKeyOf — an oss subset yields 'oss:<tool>'", newResumeKeysTest);
});

const noSignalTest = (): void => {
  it("no signal, no deadline → never stops, signal never aborts", () => {
    const stop = createStopController({ now: () => 0 });
    expect(stop.check()).toBeUndefined();
    expect(stop.reason()).toBeUndefined();
    expect(stop.signal.aborted).toBe(false);
    stop.dispose();
  });
};

const manualAbortTest = (): void => {
  it("manual abort is recorded eagerly and propagates to the run signal", () => {
    const controller = new AbortController();
    const stop = createStopController({
      now: () => 0,
      signal: controller.signal,
    });
    controller.abort();
    expect(stop.reason()).toBe("manual");
    expect(stop.check()).toBe("manual");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });
};

const polledDeadlineTest = (): void => {
  it("deadline without a timer is polled on check(); aborts in-flight at once", () => {
    const clock = createStateCell(0);
    const stop = createStopController({
      now: () => clock.get(),
      deadline: { at: 10, graceMs: 500 },
    });
    expect(stop.check()).toBeUndefined();
    clock.set(10);
    // reason() never polls: the clock is read only at dispatch points.
    expect(stop.reason()).toBeUndefined();
    expect(stop.check()).toBe("deadline");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });
};

const pastDeadlineTest = (): void => {
  it("a deadline already in the past stops before anything is dispatched", () => {
    const stop = createStopController({
      now: () => 50,
      deadline: { at: 10, graceMs: 0 },
    });
    expect(stop.reason()).toBe("deadline");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });
};

const firstCauseTest = (): void => {
  it("the first cause wins: deadline, then a manual abort only cuts the grace short", () => {
    const timers = createStateCell<readonly (() => void)[]>([]);
    const controller = new AbortController();
    const stop = createStopController({
      now: () => 0,
      signal: controller.signal,
      deadline: { at: 100, graceMs: 30 },
      setTimer: (fn) => {
        timers.set([...timers.get(), fn]);
        return () => undefined;
      },
    });
    timers.get()[0]?.();
    expect(stop.reason()).toBe("deadline");
    expect(stop.signal.aborted).toBe(false);
    controller.abort();
    expect(stop.reason()).toBe("deadline");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });
};

const disposeTest = (): void => {
  it("dispose cancels armed timers and stops listening to the external signal", () => {
    const cancelled = createStateCell<readonly number[]>([]);
    const controller = new AbortController();
    const stop = createStopController({
      now: () => 0,
      signal: controller.signal,
      deadline: { at: 100, graceMs: 30 },
      setTimer: (_fn, ms) => () => {
        cancelled.set([...cancelled.get(), ms]);
      },
    });
    stop.dispose();
    expect(cancelled.get()).toEqual([100]);
    controller.abort();
    expect(stop.reason()).toBeUndefined();
  });
};

describe("createStopController", () => {
  noSignalTest();
  manualAbortTest();
  polledDeadlineTest();
  pastDeadlineTest();
  firstCauseTest();
  disposeTest();
});

describe("statusOf", () => {
  it("maps the stop reason onto the outcome status", () => {
    expect(statusOf(undefined)).toBe("completed");
    expect(statusOf("manual")).toBe("stopped-manual");
    expect(statusOf("deadline")).toBe("stopped-deadline");
  });
});

const trackerCountsTest = (): void => {
  it("counts per-stream statuses like coverage and emits immutable snapshots", () => {
    const emitted = snapshotsCell();
    const tracker = createProgressTracker(["oss", "pi"], (p) => {
      emitted.add({ done: p.done, pending: p.pending });
    });
    expect(tracker.enter("discover")).toMatchObject({ done: 0, total: 0, pending: 0 });
    const started = tracker.begin({ total: 2, readSkipped: 1 });
    expect(started).toMatchObject({ done: 0, total: 2, pending: 2 });
    // Read-phase skipped files count as skipped for every stream.
    expect(started.perStream).toEqual({
      oss: { checked: 0, skipped: 1, errors: 0 },
      pi: { checked: 0, skipped: 1, errors: 0 },
    });
    const first = tracker.complete(statusScan("a.ts", "checked", "error"));
    const second = tracker.complete(statusScan("b.ts", "checked", "skipped"));
    expect(first).toMatchObject({ done: 0, pending: 2 });
    expect(second).toMatchObject({ done: 0, pending: 2 });
    expect(second.perStream).toEqual({
      oss: { checked: 2, skipped: 1, errors: 0 },
      pi: { checked: 0, skipped: 2, errors: 1 },
    });
    // Earlier snapshots are not mutated by later completions.
    expect(first.perStream.oss).toEqual({ checked: 1, skipped: 1, errors: 0 });
    expect(Object.isFrozen(first)).toBe(true);
    expect(emitted.items().map((e) => e.done)).toEqual([0, 0, 0, 0]);
  });
};

const completeAfterAllStreamsTest = (): void => {
  it("counts a group done only after every stream has a checked result", () => {
    const tracker = createProgressTracker(["oss", "pi"], undefined);
    tracker.begin({ total: 2, readSkipped: 0 });
    const incomplete = tracker.complete(statusScan("a.ts", "checked", "skipped"));
    expect(incomplete).toMatchObject({ done: 0, pending: 2 });

    const complete = tracker.complete(statusScan("b.ts", "checked", "checked"));
    expect(complete).toMatchObject({ done: 1, pending: 1 });
  });
};

const DUPLICATE_GROUP: DedupeGroup = {
  ...group("a/x.ts", "dupsha"),
  members: ["a/x.ts", "b/y.ts", "c/z.ts"].map((path) => ({
    path,
    absPath: `/repo/${path}`,
    mode: 0o10_0644,
    sha256: "dupsha",
    sizeBytes: 1,
  })),
  paths: ["a/x.ts", "b/y.ts", "c/z.ts"],
};

const CUT_VERDICTS = [
  { path: "a.bin", verdict: "skipped", reason: "binary", findingIds: [] },
  { path: "b.bin", verdict: "skipped", reason: "binary", findingIds: [] },
] as const;

const weightedScans = (): readonly GroupScan[] => [
  groupScan(
    DUPLICATE_GROUP,
    new Map([
      ["oss", "checked"],
      ["pi", "skipped"],
    ]),
  ),
  statusScan("solo.ts", "error", "checked"),
  groupScan(
    PSEUDO_GROUP,
    new Map([
      ["oss", "checked"],
      ["pi", "skipped"],
    ]),
  ),
];

const weightedCoverageTest = (): void => {
  it("weights a multi-path group by its paths: perStream equals coverage", () => {
    // A dedupe group stands for every path sharing its content; coverage
    // counts files, so a 3-path group contributes 3 to its stream tallies.
    // Status mix: a resumed stream also lands as "checked" here — the
    // tracker sees the same perStream map sumCoverage folds later.
    const scans = weightedScans();
    const tracker = createProgressTracker(["oss", "pi"], undefined);
    // 3 groups, 2 files cut in the read phase.
    const started = tracker.begin({ total: scans.length, readSkipped: 2 });
    expect(started.perStream.oss).toEqual({ checked: 0, skipped: 2, errors: 0 });
    const snapshots = scans.map((scan) => tracker.complete(scan));
    const last = snapshots.at(-1);
    // done/total stay in group units even though files > groups. These
    // groups remain pending because each contains a technical skip/error.
    expect(last).toMatchObject({
      done: 0,
      total: 3,
      pending: 3,
      phase: "scan",
    });
    expect(last?.perStream).toEqual({
      oss: { checked: 3, skipped: 3, errors: 1 },
      pi: { checked: 1, skipped: 6, errors: 0 },
    });
    // The contract: identical to the final ScanOutcome.coverage.
    expect(last?.perStream).toEqual(sumCoverage(scans, ["oss", "pi"], CUT_VERDICTS));
    // A mid-run snapshot keeps its own tallies and stays frozen.
    expect(snapshots[0]?.perStream.oss).toEqual({ checked: 3, skipped: 2, errors: 0 });
    expect(Object.isFrozen(snapshots[0])).toBe(true);
    expect(Object.isFrozen(snapshots[0]?.perStream)).toBe(true);
  });
};

describe("createProgressTracker", () => {
  trackerCountsTest();
  completeAfterAllStreamsTest();
  weightedCoverageTest();
});

const trackerOf = (): {
  readonly tracker: ReturnType<typeof createProgressTracker>;
  readonly snapshots: ReturnType<typeof snapshotsCell>;
} => {
  const snapshots = snapshotsCell();
  const tracker = createProgressTracker(["oss", "pi"], (progress) => {
    snapshots.add({ done: progress.done, pending: progress.pending });
  });
  tracker.begin({ total: 2, readSkipped: 0 });
  return { tracker, snapshots };
};

const fileDenominatorTest = (): void => {
  it("carries the file-unit denominator when the caller knows it", () => {
    const tracker = createProgressTracker(["oss"], undefined);
    expect(tracker.begin({ total: 2, readSkipped: 1 })).not.toHaveProperty("files");
    expect(tracker.begin({ total: 2, readSkipped: 1, files: 26 })).toMatchObject({
      total: 2,
      files: 26,
    });
    const snap = tracker.complete(groupScan(group("a.ts"), new Map([["oss", "checked"]])));
    expect(snap.files).toBe(26);
  });
};

const doubleCountTest = (): void => {
  it("counts a group once, after its last stream finishes", () => {
    const { tracker, snapshots } = trackerOf();
    const partial = groupScan(group("a.ts"), new Map([["oss", "checked"]]));
    tracker.complete(partial);
    // Pi has not finished yet: the group is not done.
    expect(snapshots.items().at(-1)?.done).toBe(0);

    const complete = groupScan(
      group("a.ts"),
      new Map([
        ["oss", "checked"],
        ["pi", "checked"],
      ]),
    );
    tracker.complete(complete);
    expect(snapshots.items().at(-1)?.done).toBe(1);

    // A replayed completion must not double-count the same group.
    tracker.complete(complete);
    expect(snapshots.items().at(-1)?.done).toBe(1);
  });
};

describe("progress tracker done accounting", () => {
  fileDenominatorTest();
  doubleCountTest();
});
