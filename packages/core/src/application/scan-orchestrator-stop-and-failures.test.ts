import { describe, expect, it, vi } from "vitest";

import type { DetectorResult } from "../index.js";
import {
  BASE_CONFIG,
  depsFor,
  detectorStub,
  okResult,
  SERIAL,
  sixFiles,
} from "./scan-orchestrator.fixture.js";
import type { GroupCompleted, ScanProgress } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

describe("runScan progress, stop and resume", () => {
  it("onProgress: phases in order, done monotonic, total = groups", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
      ["c.ts", { text: "c" }],
    ]);
    const snapshots: ScanProgress[] = [];
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      { ...depsFor(files, [oss]), onProgress: (p) => snapshots.push(p) },
    );
    expect(snapshots.map((s) => s.phase)).toEqual([
      "discover",
      "read",
      "scan",
      "scan",
      "scan",
      "scan",
      "fuse",
      "done",
    ]);
    const scanPhase = snapshots.filter((s) => s.phase === "scan");
    expect(scanPhase.map((s) => s.done)).toEqual([0, 1, 2, 3]);
    expect(scanPhase.every((s) => s.total === 3)).toBe(true);
    expect(scanPhase.map((s) => s.pending)).toEqual([3, 2, 1, 0]);
    expect(out.status).toBe("completed");
    expect(out.progress).toEqual(snapshots.at(-1));
    expect(out.progress.perStream.oss).toEqual(out.coverage.oss);
  });

  it.each(["oss", "pi"] as const)(
    "manual abort mid-%s run leaves later groups untouched",
    async (stream) => {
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
      expect([...oss.calls].sort()).toEqual(["a.ts"]);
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
    },
  );

  it.each(["oss", "pi"] as const)(
    "a signal aborted before %s dispatch leaves all groups pending",
    async (stream) => {
      const detector = detectorStub(stream, () => okResult([]));
      const completed: GroupCompleted[] = [];
      const out = await runScan(
        { ...BASE_CONFIG, streams: [stream] },
        {
          ...depsFor(sixFiles(), [detector]),
          signal: AbortSignal.abort(),
          onGroupCompleted: (group) => completed.push(group),
        },
      );
      expect(detector.calls).toEqual([]);
      expect(completed).toEqual([]);
      expect(out.status).toBe("stopped-manual");
      expect(out.files).toEqual([]);
      expect(out.progress).toMatchObject({ done: 0, total: 6, pending: 6 });
    },
  );

  it("deadline via now() polling → stopped-deadline, no timer needed", async () => {
    const clock = { t: 0 };
    const oss = detectorStub("oss", () => {
      clock.t += 60;
      return okResult([]);
    });
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
      {
        ...depsFor(sixFiles(), [oss]),
        now: () => clock.t,
        deadline: { at: 100, graceMs: 0 },
      },
    );
    expect([...oss.calls].sort()).toEqual(["a.ts", "b.ts"]);
    expect(out.status).toBe("stopped-deadline");
    expect(out.progress).toMatchObject({ done: 2, total: 6, pending: 4 });
  });

  it("deadline timer: in-flight detectors are aborted after the grace period", async () => {
    const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
    const setTimer = (fn: () => void, ms: number): (() => void) => {
      const timer = { fn, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    };
    const seenAbort: string[] = [];
    // Detectors block until their signal aborts — only the grace timer
    // can release them.
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          input.signal.addEventListener("abort", () => {
            seenAbort.push(input.item.path);
            resolve({ status: "error", code: "oss-aborted" });
          });
        }),
    );
    const running = runScan(
      { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
      {
        ...depsFor(sixFiles(), [oss]),
        now: () => 0,
        deadline: { at: 1000, graceMs: 50 },
        setTimer,
      },
    );
    await vi.waitFor(() => expect(oss.calls).toEqual(["a.ts"]));
    expect(timers.map((t) => t.ms)).toEqual([1000]);
    // Deadline fires: grace timer armed, detectors still running.
    timers[0]?.fn();
    expect(timers.map((t) => t.ms)).toEqual([1000, 50]);
    expect(seenAbort).toEqual([]);
    // Grace elapses: in-flight detectors get the abort. b was admitted
    // but queued on the oss semaphore — by the time it runs the signal
    // is already aborted, so the detector is gated (skipped) instead of
    // invoked on a dead signal.
    timers[1]?.fn();
    const out = await running;
    expect(seenAbort).toEqual(["a.ts"]);
    expect(out.status).toBe("stopped-deadline");
    // a's abort error and b's gate are persisted as skipped work, never as
    // detector errors. Neither counts toward done, so all six remain pending.
    expect(out.files.map((file) => [file.path, file.verdict])).toEqual([
      ["a.ts", "skipped"],
      ["b.ts", "skipped"],
    ]);
    expect(out.coverage.oss).toEqual({ checked: 0, skipped: 2, errors: 0 });
    expect(out.progress).toMatchObject({ done: 0, total: 6, pending: 6 });
  });

  it("a run that finishes before the deadline cancels its timer", async () => {
    const cancelled: number[] = [];
    const setTimer = (_fn: () => void, ms: number): (() => void) => {
      return () => {
        cancelled.push(ms);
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
    expect(cancelled).toEqual([5000]);
  });

  it("a throwing onGroupCompleted stops dispatch, aborts in-flight work, drains admitted groups, then rejects", async () => {
    const order: string[] = [];
    const completions: GroupCompleted[] = [];
    const finishers = new Map<string, (result: DetectorResult) => void>();
    const startedAfterFailure: string[] = [];
    let sinkFailed = false;
    // Each detector call hangs on a deferred — it settles only through an
    // explicit test resolution or the run's abort signal, so anything
    // still running at rejection time stays visible.
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          const path = input.item.path;
          if (sinkFailed) {
            startedAfterFailure.push(path);
          }
          const state = { done: false };
          const finish = (result: DetectorResult): void => {
            if (state.done) {
              return;
            }
            state.done = true;
            order.push(`settled:${path}`);
            resolve(result);
          };
          input.signal.addEventListener("abort", () =>
            finish({ status: "error", code: "oss-aborted" }),
          );
          finishers.set(path, finish);
        }),
    );
    const sinkError = new Error("history write failed");
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
      },
      {
        ...depsFor(sixFiles(), [oss]),
        onGroupCompleted: (group) => {
          completions.push(group);
          sinkFailed = true;
          throw sinkError;
        },
      },
    );
    const observed = running.then(
      () => "resolved" as const,
      (error: unknown) => {
        order.push("rejected");
        return error;
      },
    );
    // oss limit 4 with admission window 8 → a–d detector calls are in
    // flight; e/f wait behind the stream semaphore until one slot frees.
    await vi.waitFor(() => expect(finishers.size).toBe(4));
    finishers.get("a.ts")?.(okResult([]));
    const failure = await observed;
    // Let every already-queued microtask run — a leaked dispatch or a
    // late-settling task would otherwise hide behind the rejection.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The run rejects with the original persistence error — not a
    // synthesized stop outcome, not a swallowed write.
    expect(failure).toBe(sinkError);
    // Every admitted detector settled BEFORE the rejection — nothing is
    // left running into the caller's close().
    expect(order).toEqual([
      "settled:a.ts",
      "settled:b.ts",
      "settled:c.ts",
      "settled:d.ts",
      "settled:e.ts",
      "rejected",
    ]);
    // e receives the released semaphore slot before a's sink callback
    // runs; no detector starts after the sink failure is latched.
    expect(oss.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    expect(startedAfterFailure).toEqual([]);
    // The dead sink is never called again during the b–e drain.
    expect(completions.map((g) => g.paths[0])).toEqual(["a.ts"]);
  });

  it("a throwing onProgress stops dispatch, drains admitted groups, then rejects", async () => {
    const order: string[] = [];
    const finishers = new Map<string, (result: DetectorResult) => void>();
    const sinkError = new Error("progress write failed");
    const startedAfterFailure: string[] = [];
    const postFailureProgress: ScanProgress[] = [];
    let sinkFailed = false;
    let closed = false;
    let callbacksAfterClose = 0;
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          const path = input.item.path;
          if (sinkFailed) {
            startedAfterFailure.push(path);
          }
          const state = { done: false };
          const finish = (result: DetectorResult): void => {
            if (state.done) {
              return;
            }
            state.done = true;
            order.push(`settled:${path}`);
            resolve(result);
          };
          input.signal.addEventListener("abort", () =>
            finish({ status: "error", code: "oss-aborted" }),
          );
          finishers.set(path, finish);
        }),
    );
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
      },
      {
        ...depsFor(sixFiles(), [oss]),
        onProgress: (progress) => {
          if (closed) {
            callbacksAfterClose += 1;
          }
          if (sinkFailed) {
            postFailureProgress.push(progress);
          }
          if (!sinkFailed && progress.phase === "scan" && progress.done === 1) {
            sinkFailed = true;
            throw sinkError;
          }
        },
      },
    );
    const observed = running.then(
      () => "resolved" as const,
      (error: unknown) => {
        closed = true;
        order.push("rejected");
        return error;
      },
    );
    await vi.waitFor(() => expect(finishers.size).toBe(4));
    finishers.get("a.ts")?.(okResult([]));
    const failure = await observed;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(failure).toBe(sinkError);
    expect(order).toEqual([
      "settled:a.ts",
      "settled:b.ts",
      "settled:c.ts",
      "settled:d.ts",
      "settled:e.ts",
      "rejected",
    ]);
    expect(oss.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    expect(startedAfterFailure).toEqual([]);
    expect(postFailureProgress).toEqual([]);
    expect(callbacksAfterClose).toBe(0);
  });

  it("emitted resumeKeys carry the subset stream key; full tools keep 'sha|oss'", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], ossTools: ["fio"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed.flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss:fio"]);

    const full: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], ossTools: ["gitleaks", "fio"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => full.push(g),
      },
    );
    // The full set collapses to the historical key form — old 'sha|oss'
    // rows stay valid for resume (StreamKey contract).
    expect(full.flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss"]);
  });
});
