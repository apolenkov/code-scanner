import { describe, expect, it } from "vitest";

import { OSS_TOOLS } from "../domain/finding-kind.js";
import { sumCoverage } from "./scan-aggregation.js";
import {
  createProgressTracker,
  resumeKey,
  streamKeyOf,
} from "./scan-progress.js";
import { newResumeKeys } from "./scan-resume-keys.js";
import { createStopController, statusOf } from "./scan-stop-controller.js";
import type { DedupeGroup, GroupScan } from "./scan-types.js";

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

const groupScan = (
  g: DedupeGroup,
  perStream: GroupScan["perStream"],
): GroupScan => ({
  group: g,
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream,
});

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
    const pseudo: DedupeGroup = {
      canonical: {
        path: "big.bin",
        absPath: "/repo/big.bin",
        mode: 0o10_0644,
        sha256: "",
        sizeBytes: 0,
      },
      members: [
        {
          path: "big.bin",
          absPath: "/repo/big.bin",
          mode: 0o10_0644,
          sha256: "",
          sizeBytes: 0,
        },
      ],
      paths: ["big.bin"],
      skippedReason: "size",
    };
    expect(resumeKey(pseudo, "oss")).toBe("path:big.bin|oss");
  });

  it("carries a subset stream key verbatim ('<sha>|<streamKey>')", () => {
    expect(resumeKey(group("a.ts", "abc"), "oss:fio")).toBe("abc|oss:fio");
    const pseudo: DedupeGroup = {
      canonical: {
        path: "big.bin",
        absPath: "/repo/big.bin",
        mode: 0o10_0644,
        sha256: "",
        sizeBytes: 0,
      },
      members: [
        {
          path: "big.bin",
          absPath: "/repo/big.bin",
          mode: 0o10_0644,
          sha256: "",
          sizeBytes: 0,
        },
      ],
      paths: ["big.bin"],
      skippedReason: "size",
    };
    expect(resumeKey(pseudo, "oss:gitleaks")).toBe("path:big.bin|oss:gitleaks");
  });
});

describe("newResumeKeys", () => {
  const pinnedPi = {
    providerId: "gateway",
    modelId: "model-a",
    modelRevision: "release-42",
    routeFingerprint: "route-42",
    detectorVersion: "pi@test",
    contractVersion: "pi-review-v1",
  } as const;

  it("keys checked streams via streamKeyOf — an oss subset yields 'oss:<tool>'", () => {
    const scan = groupScan(
      group("a.ts", "abc"),
      new Map([
        ["oss", "checked"],
        ["pi", "checked"],
        ["agw", "skipped"],
      ]),
    );
    // Historical form: no ossTools → bare 'oss'.
    expect(newResumeKeys(scan, undefined, undefined, pinnedPi)).toEqual([
      "abc|oss",
      "abc|pi",
    ]);
    expect(newResumeKeys(scan, undefined, ["fio"], pinnedPi)).toEqual([
      "abc|oss:fio",
      "abc|pi",
    ]);
    // The resumed filter sees the keyed form.
    expect(
      newResumeKeys(
        scan,
        new Map([["abc|oss:fio", { findings: [] }]]),
        ["fio"],
        pinnedPi,
      ),
    ).toEqual(["abc|pi"]);
  });
});

describe("createStopController", () => {
  it("no signal, no deadline → never stops, signal never aborts", () => {
    const stop = createStopController({ now: () => 0 });
    expect(stop.check()).toBeUndefined();
    expect(stop.reason()).toBeUndefined();
    expect(stop.signal.aborted).toBe(false);
    stop.dispose();
  });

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

  it("deadline without a timer is polled on check(); aborts in-flight at once", () => {
    const clock = { t: 0 };
    const stop = createStopController({
      now: () => clock.t,
      deadline: { at: 10, graceMs: 500 },
    });
    expect(stop.check()).toBeUndefined();
    clock.t = 10;
    // reason() never polls: the clock is read only at dispatch points.
    expect(stop.reason()).toBeUndefined();
    expect(stop.check()).toBe("deadline");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });

  it("a deadline already in the past stops before anything is dispatched", () => {
    const stop = createStopController({
      now: () => 50,
      deadline: { at: 10, graceMs: 0 },
    });
    expect(stop.reason()).toBe("deadline");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });

  it("the first cause wins: deadline, then a manual abort only cuts the grace short", () => {
    const timers: (() => void)[] = [];
    const controller = new AbortController();
    const stop = createStopController({
      now: () => 0,
      signal: controller.signal,
      deadline: { at: 100, graceMs: 30 },
      setTimer: (fn) => {
        timers.push(fn);
        return () => undefined;
      },
    });
    timers[0]?.();
    expect(stop.reason()).toBe("deadline");
    expect(stop.signal.aborted).toBe(false);
    controller.abort();
    expect(stop.reason()).toBe("deadline");
    expect(stop.signal.aborted).toBe(true);
    stop.dispose();
  });

  it("dispose cancels armed timers and stops listening to the external signal", () => {
    const cancelled: number[] = [];
    const controller = new AbortController();
    const stop = createStopController({
      now: () => 0,
      signal: controller.signal,
      deadline: { at: 100, graceMs: 30 },
      setTimer: (_fn, ms) => () => {
        cancelled.push(ms);
      },
    });
    stop.dispose();
    expect(cancelled).toEqual([100]);
    controller.abort();
    expect(stop.reason()).toBeUndefined();
  });
});

describe("statusOf", () => {
  it("maps the stop reason onto the outcome status", () => {
    expect(statusOf(undefined)).toBe("completed");
    expect(statusOf("manual")).toBe("stopped-manual");
    expect(statusOf("deadline")).toBe("stopped-deadline");
  });
});

describe("createProgressTracker", () => {
  it("counts per-stream statuses like coverage and emits immutable snapshots", () => {
    const emitted: { done: number; phase: string }[] = [];
    const tracker = createProgressTracker(["oss", "pi"], (p) =>
      emitted.push({ done: p.done, phase: p.phase }),
    );
    expect(tracker.enter("discover")).toMatchObject({
      done: 0,
      total: 0,
      pending: 0,
      phase: "discover",
    });
    const started = tracker.begin(2, 1);
    expect(started).toMatchObject({ done: 0, total: 2, pending: 2 });
    // Read-phase skipped files count as skipped for every stream.
    expect(started.perStream).toEqual({
      oss: { checked: 0, skipped: 1, errors: 0 },
      pi: { checked: 0, skipped: 1, errors: 0 },
    });
    const first = tracker.complete(
      groupScan(
        group("a.ts"),
        new Map([
          ["oss", "checked"],
          ["pi", "error"],
        ]),
      ),
    );
    const second = tracker.complete(
      groupScan(
        group("b.ts"),
        new Map([
          ["oss", "checked"],
          ["pi", "skipped"],
        ]),
      ),
    );
    expect(first).toMatchObject({ done: 0, pending: 2 });
    expect(second).toMatchObject({ done: 0, pending: 2 });
    expect(second.perStream).toEqual({
      oss: { checked: 2, skipped: 1, errors: 0 },
      pi: { checked: 0, skipped: 2, errors: 1 },
    });
    // Earlier snapshots are not mutated by later completions.
    expect(first.perStream.oss).toEqual({ checked: 1, skipped: 1, errors: 0 });
    expect(Object.isFrozen(first)).toBe(true);
    expect(emitted.map((e) => e.done)).toEqual([0, 0, 0, 0]);
  });

  it("counts a group done only after every stream has a checked result", () => {
    const tracker = createProgressTracker(["oss", "pi"], undefined);
    tracker.begin(2, 0);
    const incomplete = tracker.complete(
      groupScan(
        group("a.ts"),
        new Map([
          ["oss", "checked"],
          ["pi", "skipped"],
        ]),
      ),
    );
    expect(incomplete).toMatchObject({ done: 0, pending: 2 });

    const complete = tracker.complete(
      groupScan(
        group("b.ts"),
        new Map([
          ["oss", "checked"],
          ["pi", "checked"],
        ]),
      ),
    );
    expect(complete).toMatchObject({ done: 1, pending: 1 });
  });

  it("weights a multi-path group by its paths: perStream equals coverage", () => {
    // A dedupe group stands for every path sharing its content; coverage
    // counts files, so a 3-path group contributes 3 to its stream tallies.
    const dup: DedupeGroup = {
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
    // Path-only pseudo-group: one path, no content hash.
    const pseudo: DedupeGroup = {
      canonical: {
        path: "big.bin",
        absPath: "/repo/big.bin",
        mode: 0o10_0644,
        sha256: "",
        sizeBytes: 0,
      },
      members: [
        {
          path: "big.bin",
          absPath: "/repo/big.bin",
          mode: 0o10_0644,
          sha256: "",
          sizeBytes: 0,
        },
      ],
      paths: ["big.bin"],
      skippedReason: "size",
    };
    // Status mix: a resumed stream also lands as "checked" here — the
    // tracker sees the same perStream map sumCoverage folds later.
    const scans = [
      groupScan(
        dup,
        new Map([
          ["oss", "checked"],
          ["pi", "skipped"],
        ]),
      ),
      groupScan(
        group("solo.ts"),
        new Map([
          ["oss", "error"],
          ["pi", "checked"],
        ]),
      ),
      groupScan(
        pseudo,
        new Map([
          ["oss", "checked"],
          ["pi", "skipped"],
        ]),
      ),
    ];
    const tracker = createProgressTracker(["oss", "pi"], undefined);
    // 3 groups, 2 files cut in the read phase.
    const started = tracker.begin(scans.length, 2);
    expect(started.perStream.oss).toEqual({
      checked: 0,
      skipped: 2,
      errors: 0,
    });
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
    const cut = ["a.bin", "b.bin"].map((path) => ({
      path,
      verdict: "skipped" as const,
      reason: "binary" as const,
      findingIds: [],
    }));
    expect(last?.perStream).toEqual(sumCoverage(scans, ["oss", "pi"], cut));
    // A mid-run snapshot keeps its own tallies and stays frozen.
    expect(snapshots[0]?.perStream.oss).toEqual({
      checked: 3,
      skipped: 2,
      errors: 0,
    });
    expect(Object.isFrozen(snapshots[0])).toBe(true);
    expect(Object.isFrozen(snapshots[0]?.perStream)).toBe(true);
  });
});

describe("progress tracker done accounting", () => {
  const trackerOf = () => {
    const snapshots: { done: number; pending: number }[] = [];
    const tracker = createProgressTracker(["oss", "pi"], (progress) => {
      snapshots.push({ done: progress.done, pending: progress.pending });
    });
    tracker.begin(2, 0);
    return { tracker, snapshots };
  };

  it("carries the file-unit denominator when the caller knows it", () => {
    const tracker = createProgressTracker(["oss"], undefined);
    expect(tracker.begin(2, 1)).not.toHaveProperty("files");
    expect(tracker.begin(2, 1, 26)).toMatchObject({ total: 2, files: 26 });
    const snap = tracker.complete(
      groupScan(group("a.ts"), new Map([["oss", "checked"]])),
    );
    expect(snap.files).toBe(26);
  });

  it("counts a group once, after its last stream finishes", () => {
    const { tracker, snapshots } = trackerOf();
    const partial = groupScan(group("a.ts"), new Map([["oss", "checked"]]));
    tracker.complete(partial);
    // Pi has not finished yet: the group is not done.
    expect(snapshots.at(-1)?.done).toBe(0);

    const complete = groupScan(
      group("a.ts"),
      new Map([
        ["oss", "checked"],
        ["pi", "checked"],
      ]),
    );
    tracker.complete(complete);
    expect(snapshots.at(-1)?.done).toBe(1);

    // A replayed completion must not double-count the same group.
    tracker.complete(complete);
    expect(snapshots.at(-1)?.done).toBe(1);
  });
});
