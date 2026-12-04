import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CentralRun } from "./central-history.js";
import type { ProgressDto, UiProgressEvent } from "./ui-dto.js";
import { createLocalJob, type LocalJob } from "./ui-job.js";
import type { UiRouteContext } from "./ui-routes.js";
import { createUiScanDeps, flushUiRunProgress } from "./ui-scan-deps.js";
import { uiScanProgress } from "./ui-sse.js";

type FakeRes = ServerResponse & {
  writes: string[];
  ended: boolean;
  /** When false, `write` reports a full socket buffer (backpressure). */
  accepting: boolean;
};

const fakeRes = (): FakeRes => {
  const res = new EventEmitter() as unknown as FakeRes;
  res.writes = [];
  res.ended = false;
  res.accepting = true;
  Object.assign(res, {
    writeHead: () => undefined,
    end: () => {
      res.ended = true;
    },
    write: (chunk: string) => {
      res.writes.push(chunk);
      return res.accepting;
    },
  });
  return res;
};

const progressWrites = (res: FakeRes): string[] =>
  res.writes.filter((chunk) => chunk.includes("event: progress"));

const harness = (): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} => {
  const scan = { id: "s1", status: "running", streams: ["oss"] };
  const clock = { t: 0 };
  const job = createLocalJob(() => 0);
  let reads = 0;
  const ctx = {
    store: {
      getScan: () => scan,
      consolidatedFiles: () => {
        reads += 1;
        return [];
      },
      scanRuns: () => [],
    },
    runManager: {
      progress: () => job.progress,
      subscribe: (_id: string, listener: (event: UiProgressEvent) => void) => {
        job.listeners.add(listener);
        return () => job.listeners.delete(listener);
      },
    },
    readJsonBody: () => Promise.resolve(undefined),
    now: () => clock.t,
  } as unknown as UiRouteContext;
  const deps = createUiScanDeps({
    config: { cacheEnabled: false, streams: [] } as never,
    cacheDir: "/tmp",
    built: { detectors: [], close: () => Promise.resolve() },
    central: { onProgress: vi.fn() } as unknown as CentralRun,
    controller: new AbortController(),
    job,
    scanId: "s1",
    now: () => 0,
    completed: new Map(),
    entries: [],
  });
  const onProgress = (done: number): void => {
    deps.onProgress?.({
      done,
      total: 1000,
      pending: 1000 - done,
      perStream: { oss: { checked: done, skipped: 0, errors: 0 } },
      phase: "scan",
    } as never);
  };
  return { job, ctx, filesReads: () => reads, onProgress, clock, scan };
};

describe("SSE progress coalescing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("recomputes the file table at most once per interval for a burst", () => {
    const { ctx, filesReads, onProgress } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    const baseline = filesReads();
    expect(baseline).toBe(1);

    for (let i = 1; i <= 1000; i += 1) onProgress(i);
    // Leading event goes out at once; the rest wait for the interval.
    expect(filesReads() - baseline).toBeLessThanOrEqual(1);

    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1000);
    expect(filesReads() - baseline).toBeLessThanOrEqual(2);
    // The coalesced tail carries the latest snapshot, not a stale one.
    const last = progressWrites(res).at(-1) ?? "";
    expect(last).toContain('"done":1000');
    res.emit("close");
  });

  const snapshot = (done: number): ProgressDto => ({
    done,
    total: 10,
    perStream: { oss: { checked: done, skipped: 0, errors: 0 } },
    phase: { name: "scan" },
    at: 0,
  });
  const emit = (job: LocalJob, done: number): void => {
    for (const listener of job.listeners) {
      listener({ type: "progress", data: snapshot(done) });
    }
  };

  it("computes the gates once for several tabs on one periodic snapshot", () => {
    const { job, ctx, filesReads } = harness();
    const tabs = [fakeRes(), fakeRes(), fakeRes()];
    for (const res of tabs) uiScanProgress(ctx, res, "s1");
    const baseline = filesReads();

    emit(job, 5);

    expect(filesReads() - baseline).toBe(1);
    for (const res of tabs) {
      expect(progressWrites(res).at(-1)).toContain('"done":5');
      expect(progressWrites(res).at(-1)).toContain('"gates"');
    }
    for (const res of tabs) res.emit("close");
  });

  it("recomputes the gates once the 1 s window has passed", () => {
    const { job, ctx, filesReads, clock } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    const baseline = filesReads();
    emit(job, 5);
    clock.t = 999;
    emit(job, 5);
    expect(filesReads() - baseline).toBe(1);

    clock.t = 1000;
    emit(job, 5);
    expect(filesReads() - baseline).toBe(2);
    res.emit("close");
  });

  it("recomputes the gates at once when the retry attempt changes", () => {
    const { job, ctx, filesReads } = harness();
    const attempts = new Map<string, number>();
    Object.assign(ctx.runManager ?? {}, { retryAttempts: () => attempts });
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    emit(job, 5);
    const cached = filesReads();
    attempts.set("oss", 2);
    emit(job, 5);
    expect(filesReads() - cached).toBe(1);
    res.emit("close");
  });

  it("recomputes the gates at once when the scan status changes", () => {
    const { job, ctx, filesReads, scan } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    emit(job, 5);
    const cached = filesReads();
    scan.status = "completed";
    emit(job, 5);
    expect(filesReads() - cached).toBe(1);
    res.emit("close");
  });

  it("never serves the flush before done from the cache", () => {
    const { job, ctx, filesReads } = harness();
    const live = fakeRes();
    const slow = fakeRes();
    uiScanProgress(ctx, live, "s1");
    uiScanProgress(ctx, slow, "s1");
    slow.accepting = false;
    // The write of 5 fills the buffer; 6 is then held for `slow` while
    // `live` computes and caches the gates of the same snapshot.
    emit(job, 5);
    emit(job, 6);
    const cached = filesReads();

    slow.accepting = true;
    slow.emit("drain");

    expect(filesReads() - cached).toBe(1);
    expect(progressWrites(slow).at(-1)).toContain('"done":6');
    live.emit("close");
    slow.emit("close");
  });

  it("flushes the pending snapshot before the terminal event", () => {
    const { job, ctx, onProgress } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    onProgress(1);
    onProgress(2);
    onProgress(3);

    flushUiRunProgress(job);
    for (const listener of job.listeners) {
      listener({ type: "done", data: { status: "completed", at: 1 } });
    }

    const tail = res.writes.slice(-2);
    expect(tail[0]).toContain('"done":3');
    expect(tail[1]).toContain("event: done");
    expect(res.ended).toBe(true);
    // No timer may fire a write on the ended response.
    const count = res.writes.length;
    vi.advanceTimersByTime(5000);
    expect(res.writes).toHaveLength(count);
  });
});

describe("SSE backpressure", () => {
  it("keeps one latest snapshot for a slow client and still ends with done", () => {
    const { job, ctx, filesReads } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    res.accepting = false;
    const listener = [...job.listeners][0];
    if (listener === undefined) throw new Error("no subscriber");
    const emitProgress = (done: number): void => {
      listener({
        type: "progress",
        data: { ...job.progress, done, at: done },
      });
    };

    emitProgress(0);
    const readsAfterFirst = filesReads();
    const writesAfterFirst = res.writes.length;
    for (let i = 1; i <= 1000; i += 1) emitProgress(i);
    // Blocked socket: nothing more is written or computed.
    expect(res.writes).toHaveLength(writesAfterFirst);
    expect(filesReads()).toBe(readsAfterFirst);

    res.accepting = true;
    res.emit("drain");
    expect(progressWrites(res).at(-1)).toContain('"done":1000');
    expect(res.writes).toHaveLength(writesAfterFirst + 1);

    res.accepting = false;
    emitProgress(1001);
    listener({ type: "done", data: { status: "completed", at: 2 } });
    expect(res.writes.at(-1)).toContain("event: done");
    expect(res.ended).toBe(true);
  });
});

describe("SSE with several clients and polling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not let a blocked client hold back another, and drops it on close", () => {
    const { job, ctx } = harness();
    const fast = fakeRes();
    const slow = fakeRes();
    uiScanProgress(ctx, fast, "s1");
    uiScanProgress(ctx, slow, "s1");
    slow.accepting = false;
    const slowWrites = slow.writes.length;
    const send = (done: number): void => {
      for (const listener of job.listeners) {
        listener({
          type: "progress",
          data: { ...job.progress, done, at: done },
        });
      }
    };

    send(1);
    send(2);
    expect(progressWrites(fast).at(-1)).toContain('"done":2');
    expect(slow.writes.length).toBeGreaterThanOrEqual(slowWrites);

    // Closing with a held snapshot unsubscribes and never writes again.
    slow.emit("close");
    expect(job.listeners.size).toBe(1);
    const afterClose = slow.writes.length;
    send(3);
    slow.accepting = true;
    slow.emit("drain");
    expect(slow.writes).toHaveLength(afterClose);
    fast.emit("close");
  });

  it("delivers done to a blocked polling client and clears its timers", () => {
    const status = { value: "running" };
    const ctx = {
      store: {
        getScan: () => ({
          id: "s1",
          status: status.value,
          streams: ["oss"],
          progressDone: 1,
          progressTotal: 3,
        }),
        consolidatedFiles: () => [],
        scanRuns: () => [],
      },
      readJsonBody: () => Promise.resolve(undefined),
      now: () => 0,
    } as unknown as UiRouteContext;
    const res = fakeRes();
    res.accepting = false;
    uiScanProgress(ctx, res, "s1");

    status.value = "completed";
    vi.advanceTimersByTime(2000);

    expect(res.writes.at(-1)).toContain("event: done");
    expect(res.ended).toBe(true);
    res.emit("close");
    expect(vi.getTimerCount()).toBe(0);
  });
});
