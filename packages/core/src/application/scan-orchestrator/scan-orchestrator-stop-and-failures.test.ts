import { describe, expect, it, vi } from "vitest";

import type { DetectorResult } from "../../index.js";
import { createStateCell } from "../shared/state-cell.js";
import {
  BASE_CONFIG,
  type Collector,
  createCollector,
  depsFor,
  detectorStub,
  okResult,
  SERIAL,
  sixFiles,
} from "./scan-orchestrator.fixture.js";
import type { GroupCompleted, ScanDeps, ScanProgress } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

const expectProgressPhases = (
  snapshots: Collector<ScanProgress>,
  out: Awaited<ReturnType<typeof runScan>>,
): void => {
  expect(snapshots.items().map((s) => s.phase)).toEqual([
    "discover",
    "read",
    "scan",
    "scan",
    "scan",
    "scan",
    "fuse",
    "done",
  ]);
  const scanPhase = snapshots.items().filter((s) => s.phase === "scan");
  expect(scanPhase.map((s) => s.done)).toEqual([0, 1, 2, 3]);
  expect(scanPhase.every((s) => s.total === 3)).toBe(true);
  expect(scanPhase.map((s) => s.pending)).toEqual([3, 2, 1, 0]);
  expect(out.status).toBe("completed");
  expect(out.progress).toEqual(snapshots.items().at(-1));
  expect(out.progress.perStream.oss).toEqual(out.coverage.oss);
};

const progressPhasesTest = async (): Promise<void> => {
  const files = new Map([
    ["a.ts", { text: "a" }],
    ["b.ts", { text: "b" }],
    ["c.ts", { text: "c" }],
  ]);
  const snapshots = createCollector<ScanProgress>();
  const oss = detectorStub("oss", () => okResult([]));
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...depsFor(files, [oss]),
      onProgress: (p) => {
        snapshots.add(p);
      },
    },
  );
  expectProgressPhases(snapshots, out);
};

describe("runScan progress, stop and resume", () => {
  it("onProgress: phases in order, done monotonic, total = groups", progressPhasesTest);
});

const manualAbortTest = async (stream: "oss" | "pi"): Promise<void> => {
  const controller = new AbortController();
  const oss = detectorStub(stream, () => {
    controller.abort();
    return okResult([]);
  });
  const out = await runScan(
    { ...BASE_CONFIG, streams: [stream], concurrency: SERIAL },
    { ...depsFor(sixFiles(), [oss]), signal: controller.signal },
  );
  // Admission window = 2 × oss limit: a and b entered dispatch; a's call
  // completed as checked, b was gated by the aborted signal and persisted
  // as skipped without a resume key. The rest never reached the gate.
  expect([...oss.calls].sort((a, b) => a.localeCompare(b))).toEqual(["a.ts"]);
  expect(out.status).toBe("stopped-manual");
  expect(out.files.map((f) => [f.path, f.verdict])).toEqual([
    ["a.ts", "clean"],
    ["b.ts", "skipped"],
  ]);
  expect(out.coverage[stream]).toEqual({
    checked: 1,
    skipped: 1,
    errors: 0,
  });
  expect(out.progress).toMatchObject({
    done: 1,
    total: 6,
    pending: 5,
    phase: "done",
  });
};

describe("runScan progress, stop and resume (part 2)", () => {
  it.each(["oss", "pi"] as const)(
    "manual abort mid-%s run leaves later groups untouched",
    manualAbortTest,
  );
});

const preAbortedTest = async (stream: "oss" | "pi"): Promise<void> => {
  const detector = detectorStub(stream, () => okResult([]));
  const completed = createCollector<GroupCompleted>();
  const out = await runScan(
    { ...BASE_CONFIG, streams: [stream] },
    {
      ...depsFor(sixFiles(), [detector]),
      signal: AbortSignal.abort(),
      onGroupCompleted: (group) => {
        completed.add(group);
      },
    },
  );
  expect(detector.calls).toEqual([]);
  expect(completed.items()).toEqual([]);
  expect(out.status).toBe("stopped-manual");
  expect(out.files).toEqual([]);
  expect(out.progress).toMatchObject({ done: 0, total: 6, pending: 6 });
};

describe("runScan progress, stop and resume (part 3)", () => {
  it.each(["oss", "pi"] as const)(
    "a signal aborted before %s dispatch leaves all groups pending",
    preAbortedTest,
  );
});

const polledDeadlineTest = async (): Promise<void> => {
  const clock = createStateCell(0);
  const oss = detectorStub("oss", () => {
    clock.set(clock.get() + 60);
    return okResult([]);
  });
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
    {
      ...depsFor(sixFiles(), [oss]),
      now: () => clock.get(),
      deadline: { at: 100, graceMs: 0 },
    },
  );
  expect([...oss.calls].sort((a, b) => a.localeCompare(b))).toEqual(["a.ts", "b.ts"]);
  expect(out.status).toBe("stopped-deadline");
  expect(out.progress).toMatchObject({ done: 2, total: 6, pending: 4 });
};

describe("runScan progress, stop and resume (part 4)", () => {
  it("deadline via now() polling → stopped-deadline, no timer needed", polledDeadlineTest);
});

interface ScheduledTimer {
  readonly fn: () => void;
  readonly ms: number;
}

const timerRecorder = (): {
  readonly timers: ReturnType<typeof createStateCell<readonly ScheduledTimer[]>>;
  readonly cancelled: ReturnType<typeof createStateCell<readonly number[]>>;
  readonly setTimer: (fn: () => void, ms: number) => () => void;
} => {
  const timers = createStateCell<readonly ScheduledTimer[]>([]);
  const cancelled = createStateCell<readonly number[]>([]);
  return {
    timers,
    cancelled,
    setTimer: (fn, ms) => {
      timers.set([...timers.get(), { fn, ms }]);
      return () => {
        cancelled.set([...cancelled.get(), ms]);
      };
    },
  };
};

const abortingDetector = (seenAbort: Collector<string>): ReturnType<typeof detectorStub> =>
  detectorStub(
    "oss",
    (input) =>
      new Promise<DetectorResult>((resolve) => {
        input.signal.addEventListener("abort", () => {
          seenAbort.add(input.item.path);
          resolve({ status: "error", code: "oss-aborted" });
        });
      }),
  );

const deadlineTimerTest = async (): Promise<void> => {
  const { timers, setTimer } = timerRecorder();
  const seenAbort = createCollector<string>();
  // Detectors block until their signal aborts — only the grace timer
  // can release them.
  const oss = abortingDetector(seenAbort);
  const running = runScan(
    { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
    { ...depsFor(sixFiles(), [oss]), now: () => 0, deadline: { at: 1000, graceMs: 50 }, setTimer },
  );
  await vi.waitFor(() => {
    expect(oss.calls).toEqual(["a.ts"]);
  });
  expect(timers.get().map((t) => t.ms)).toEqual([1000]);
  // Deadline fires: grace timer armed, detectors still running.
  timers.get()[0]?.fn();
  expect(timers.get().map((t) => t.ms)).toEqual([1000, 50]);
  expect(seenAbort.items()).toEqual([]);
  // Grace elapses: in-flight detectors get the abort. b was admitted
  // but queued on the oss semaphore — by the time it runs the signal
  // is already aborted, so the detector is gated (skipped) instead of
  // invoked on a dead signal.
  timers.get()[1]?.fn();
  const out = await running;
  expect(seenAbort.items()).toEqual(["a.ts"]);
  expect(out.status).toBe("stopped-deadline");
  // a's abort error and b's gate are persisted as skipped work, never as
  // detector errors. Neither counts toward done, so all six remain pending.
  expect(out.files.map((file) => [file.path, file.verdict])).toEqual([
    ["a.ts", "skipped"],
    ["b.ts", "skipped"],
  ]);
  expect(out.coverage.oss).toEqual({ checked: 0, skipped: 2, errors: 0 });
  expect(out.progress).toMatchObject({ done: 0, total: 6, pending: 6 });
};

describe("runScan progress, stop and resume (part 5)", () => {
  it("deadline timer: in-flight detectors are aborted after the grace period", deadlineTimerTest);
});

const finishCancelsTimerTest = async (): Promise<void> => {
  const cancelled = createStateCell<readonly number[]>([]);
  const setTimer = (_fn: () => void, ms: number): (() => void) => {
    return () => {
      cancelled.set([...cancelled.get(), ms]);
    };
  };
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...depsFor(sixFiles(), [detectorStub("oss", () => okResult([]))]),
      deadline: { at: 5000, graceMs: 50 },
      setTimer,
    },
  );
  expect(out.status).toBe("completed");
  expect(cancelled.get()).toEqual([5000]);
};

describe("runScan progress, stop and resume (part 6)", () => {
  it("a run that finishes before the deadline cancels its timer", finishCancelsTimerTest);
});

interface DeferredEnv {
  readonly oss: ReturnType<typeof detectorStub>;
  readonly order: Collector<string>;
  readonly finishers: () => ReadonlyMap<string, (result: DetectorResult) => void>;
  readonly startedAfterFailure: Collector<string>;
  readonly sinkFailed: () => boolean;
  readonly markSinkFailed: () => void;
}

interface DeferredCells {
  readonly order: Collector<string>;
  readonly settled: ReturnType<typeof createStateCell<ReadonlySet<string>>>;
  readonly finishers: ReturnType<
    typeof createStateCell<ReadonlyMap<string, (result: DetectorResult) => void>>
  >;
  readonly startedAfterFailure: Collector<string>;
  readonly sinkFailed: ReturnType<typeof createStateCell<boolean>>;
}

const deferredCells = (): DeferredCells => ({
  order: createCollector<string>(),
  settled: createStateCell<ReadonlySet<string>>(new Set()),
  finishers: createStateCell<ReadonlyMap<string, (result: DetectorResult) => void>>(new Map()),
  startedAfterFailure: createCollector<string>(),
  sinkFailed: createStateCell(false),
});

const deferredOss = (cells: DeferredCells): ReturnType<typeof detectorStub> =>
  detectorStub(
    "oss",
    (input) =>
      new Promise<DetectorResult>((resolve) => {
        const path = input.item.path;
        if (cells.sinkFailed.get()) cells.startedAfterFailure.add(path);
        const finish = (result: DetectorResult): void => {
          if (cells.settled.get().has(path)) return;
          cells.settled.set(new Set([...cells.settled.get(), path]));
          cells.order.add(`settled:${path}`);
          resolve(result);
        };
        input.signal.addEventListener("abort", () => {
          finish({ status: "error", code: "oss-aborted" });
        });
        cells.finishers.set(new Map([...cells.finishers.get(), [path, finish]]));
      }),
  );

const deferredDetector = (): DeferredEnv => {
  const cells = deferredCells();
  return {
    oss: deferredOss(cells),
    order: cells.order,
    finishers: () => cells.finishers.get(),
    startedAfterFailure: cells.startedAfterFailure,
    sinkFailed: () => cells.sinkFailed.get(),
    markSinkFailed: () => {
      cells.sinkFailed.set(true);
    },
  };
};

const DEFERRED_CONFIG = {
  ...BASE_CONFIG,
  streams: ["oss"] as const,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
};

const runDeferred = (
  env: DeferredEnv,
  handlers: Pick<ScanDeps, "onGroupCompleted" | "onProgress">,
): {
  readonly running: ReturnType<typeof runScan>;
  readonly observed: Promise<unknown>;
} => {
  const running = runScan(DEFERRED_CONFIG, {
    ...depsFor(sixFiles(), [env.oss]),
    ...handlers,
  });
  const observed = running.then(
    () => "resolved" as const,
    (error: unknown) => {
      env.order.add("rejected");
      return error;
    },
  );
  return { running, observed };
};

const DRAIN_ORDER = [
  "settled:a.ts",
  "settled:b.ts",
  "settled:c.ts",
  "settled:d.ts",
  "settled:e.ts",
  "rejected",
];

const drainOnSinkErrorTest = async (): Promise<void> => {
  const env = deferredDetector();
  const completions = createCollector<GroupCompleted>();
  const sinkError = new Error("history write failed");
  const { observed } = runDeferred(env, {
    onGroupCompleted: (group) => {
      completions.add(group);
      env.markSinkFailed();
      throw sinkError;
    },
  });
  // oss limit 4 with admission window 8 → a–d detector calls are in
  // flight; e/f wait behind the stream semaphore until one slot frees.
  await vi.waitFor(() => {
    expect(env.finishers().size).toBe(4);
  });
  env.finishers().get("a.ts")?.(okResult([]));
  const failure = await observed;
  // Let every already-queued microtask run — a leaked dispatch or a
  // late-settling task would otherwise hide behind the rejection.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(failure).toBe(sinkError);
  expect(env.order.items()).toEqual(DRAIN_ORDER);
  expect(env.oss.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
  expect(env.startedAfterFailure.items()).toEqual([]);
  expect(completions.items().map((g) => g.paths[0])).toEqual(["a.ts"]);
};

describe("runScan progress, stop and resume (part 7)", () => {
  it(
    "a throwing onGroupCompleted stops dispatch, aborts in-flight work, drains admitted groups, then rejects",
    drainOnSinkErrorTest,
  );
});

const drainOnProgressErrorTest = async (): Promise<void> => {
  const env = deferredDetector();
  const sinkError = new Error("progress write failed");
  const postFailureProgress = createCollector<ScanProgress>();
  const closed = createStateCell(false);
  const callbacksAfterClose = createStateCell(0);
  const { observed } = runDeferred(env, {
    onProgress: (progress) => {
      if (closed.get()) callbacksAfterClose.set(callbacksAfterClose.get() + 1);
      if (env.sinkFailed()) postFailureProgress.add(progress);
      if (!env.sinkFailed() && progress.phase === "scan" && progress.done === 1) {
        env.markSinkFailed();
        throw sinkError;
      }
    },
  });
  await vi.waitFor(() => {
    expect(env.finishers().size).toBe(4);
  });
  env.finishers().get("a.ts")?.(okResult([]));
  const failure = await observed;
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(failure).toBe(sinkError);
  expect(env.order.items()).toEqual(DRAIN_ORDER);
  expect(env.oss.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
  expect(env.startedAfterFailure.items()).toEqual([]);
  expect(postFailureProgress.items()).toEqual([]);
  expect(callbacksAfterClose.get()).toBe(0);
};

describe("runScan progress, stop and resume (part 8)", () => {
  it(
    "a throwing onProgress stops dispatch, drains admitted groups, then rejects",
    drainOnProgressErrorTest,
  );
});

const subsetResumeKeysTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "a" }]]);
  const completed = createCollector<GroupCompleted>();
  await runScan(
    { ...BASE_CONFIG, streams: ["oss"], ossTools: ["fio"] },
    {
      ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
      onGroupCompleted: (g) => {
        completed.add(g);
      },
    },
  );
  expect(completed.items().flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss:fio"]);

  const full = createCollector<GroupCompleted>();
  await runScan(
    { ...BASE_CONFIG, streams: ["oss"], ossTools: ["gitleaks", "fio"] },
    {
      ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
      onGroupCompleted: (g) => {
        full.add(g);
      },
    },
  );
  // The full set collapses to the historical key form — old 'sha|oss'
  // rows stay valid for resume (StreamKey contract).
  expect(full.items().flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss"]);
};

describe("runScan progress, stop and resume (part 9)", () => {
  it(
    "emitted resumeKeys carry the subset stream key; full tools keep 'sha|oss'",
    subsetResumeKeysTest,
  );
});
