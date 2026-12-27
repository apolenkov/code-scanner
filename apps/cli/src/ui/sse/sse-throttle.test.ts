import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setField } from "../../test-utils/scan/mutable-fixture.js";
import type { UiProgressEvent } from "../contract/dto.js";
import { flushUiRunProgress } from "../scan-deps/scan-deps.js";
import { uiScanProgress } from "./sse.js";
import {
  enableRetryAttempts,
  harness,
  pollingContext,
} from "./sse-throttle-test/sse-progress-harness.fixture.js";
import {
  emitDoneToSubscribers,
  emitProgressFromJob,
  emitProgressSnapshot,
  fakeRes,
  type FakeSseResponse,
  liveProgressEvent,
  progressWrites,
} from "./sse-throttle-test/sse-response.fixture.js";

const useFakeTimers = (): void => {
  vi.useFakeTimers();
};

const restoreRealTimers = (): void => {
  vi.useRealTimers();
};

interface BlockedProgressClient {
  readonly res: FakeSseResponse;
  readonly listener: (event: UiProgressEvent) => void;
  readonly emitProgress: (done: number) => void;
  readonly filesReads: () => number;
  readonly readsAfterFirst: number;
  readonly writesAfterFirst: number;
}

const floodedBlockedClient = (): BlockedProgressClient => {
  const { job, ctx, filesReads } = harness();
  const res = fakeRes();
  uiScanProgress(ctx, res, "s1");
  setField(res, "accepting", false);
  const listener = [...job.listeners][0];
  if (listener === undefined) throw new Error("no subscriber");
  const emitProgress = (done: number): void => {
    listener(liveProgressEvent(job, done));
  };
  emitProgress(0);
  const readsAfterFirst = filesReads();
  const writesAfterFirst = res.writes.length;
  Array.from({ length: 1000 }, (_, index) => index + 1).forEach((done) => {
    emitProgress(done);
  });
  return { res, listener, emitProgress, filesReads, readsAfterFirst, writesAfterFirst };
};

describe("SSE progress coalescing — burst reads", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("recomputes the file table at most once per interval for a burst", () => {
    const { ctx, filesReads, onProgress } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    const baseline = filesReads();
    expect(baseline).toBe(1);

    Array.from({ length: 1000 }, (_, index) => index + 1).forEach((done) => {
      onProgress(done);
    });
    expect(filesReads() - baseline).toBeLessThanOrEqual(1);

    vi.advanceTimersByTime(1000);
    vi.advanceTimersByTime(1000);
    expect(filesReads() - baseline).toBeLessThanOrEqual(2);
    const last = progressWrites(res).at(-1) ?? "";
    expect(last).toContain('"done":1000');
    res.emit("close");
  });
});

describe("SSE progress coalescing — shared tab gates", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("computes the gates once for several tabs on one periodic snapshot", () => {
    const { job, ctx, filesReads } = harness();
    const tabs = [fakeRes(), fakeRes(), fakeRes()];
    tabs.forEach((res) => {
      uiScanProgress(ctx, res, "s1");
    });
    const baseline = filesReads();

    emitProgressSnapshot(job, 5);

    expect(filesReads() - baseline).toBe(1);
    tabs.forEach((res) => {
      expect(progressWrites(res).at(-1)).toContain('"done":5');
      expect(progressWrites(res).at(-1)).toContain('"gates"');
      expect(progressWrites(res).at(-1)).toContain('"outcome"');
    });
    tabs.forEach((res) => {
      res.emit("close");
    });
  });
});

describe("SSE progress coalescing — gate cache window", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("recomputes the gates once the 1 s window has passed", () => {
    const { job, ctx, filesReads, clock } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    const baseline = filesReads();
    emitProgressSnapshot(job, 5);
    setField(clock, "t", 999);
    emitProgressSnapshot(job, 5);
    expect(filesReads() - baseline).toBe(1);

    setField(clock, "t", 1000);
    emitProgressSnapshot(job, 5);
    expect(filesReads() - baseline).toBe(2);
    res.emit("close");
  });

  it("recomputes the gates at once when the retry attempt changes", () => {
    const { job, ctx, filesReads } = harness();
    const attempts = enableRetryAttempts(ctx);
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    emitProgressSnapshot(job, 5);
    const cached = filesReads();
    attempts.set("oss", 2);
    emitProgressSnapshot(job, 5);
    expect(filesReads() - cached).toBe(1);
    res.emit("close");
  });
});

describe("SSE progress coalescing — scan status invalidation", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("recomputes the gates at once when the scan status changes", () => {
    const { job, ctx, filesReads, scan } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    emitProgressSnapshot(job, 5);
    const cached = filesReads();
    setField(scan, "status", "completed");
    emitProgressSnapshot(job, 5);
    expect(filesReads() - cached).toBe(1);
    res.emit("close");
  });
});

describe("SSE progress coalescing — flush before done", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("never serves the flush before done from the cache", () => {
    const { job, ctx, filesReads } = harness();
    const live = fakeRes();
    const slow = fakeRes();
    uiScanProgress(ctx, live, "s1");
    uiScanProgress(ctx, slow, "s1");
    setField(slow, "accepting", false);
    // The write of 5 fills the buffer; 6 is then held for `slow` while
    // `live` computes and caches the gates of the same snapshot.
    emitProgressSnapshot(job, 5);
    emitProgressSnapshot(job, 6);
    const cached = filesReads();

    setField(slow, "accepting", true);
    slow.emit("drain");

    expect(filesReads() - cached).toBe(1);
    expect(progressWrites(slow).at(-1)).toContain('"done":6');
    live.emit("close");
    slow.emit("close");
  });
});

describe("SSE progress coalescing — pending terminal snapshot", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("flushes the pending snapshot before the terminal event", () => {
    const { job, ctx, onProgress } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    onProgress(1);
    onProgress(2);
    onProgress(3);

    flushUiRunProgress(job);
    emitDoneToSubscribers(job, 1);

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
  it("holds writes and gate recomputation while the socket is blocked", () => {
    const { res, filesReads, readsAfterFirst, writesAfterFirst } = floodedBlockedClient();
    // Blocked socket: nothing more is written or computed.
    expect(res.writes).toHaveLength(writesAfterFirst);
    expect(filesReads()).toBe(readsAfterFirst);
    res.emit("close");
  });

  it("flushes the latest held snapshot on drain and still ends with done", () => {
    const { res, listener, emitProgress, writesAfterFirst } = floodedBlockedClient();
    setField(res, "accepting", true);
    res.emit("drain");
    expect(progressWrites(res).at(-1)).toContain('"done":1000');
    expect(res.writes).toHaveLength(writesAfterFirst + 1);

    setField(res, "accepting", false);
    emitProgress(1001);
    listener({ type: "done", data: { status: "completed", at: 2 } });
    expect(res.writes.at(-1)).toContain("event: done");
    expect(res.ended).toBe(true);
    res.emit("close");
  });
});

describe("SSE with several clients", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("does not let a blocked client hold back another, and drops it on close", () => {
    const { job, ctx } = harness();
    const fast = fakeRes();
    const slow = fakeRes();
    uiScanProgress(ctx, fast, "s1");
    uiScanProgress(ctx, slow, "s1");
    setField(slow, "accepting", false);
    const slowWrites = slow.writes.length;

    emitProgressFromJob(job, 1);
    emitProgressFromJob(job, 2);
    expect(progressWrites(fast).at(-1)).toContain('"done":2');
    expect(slow.writes.length).toBeGreaterThanOrEqual(slowWrites);

    // Closing with a held snapshot unsubscribes and never writes again.
    slow.emit("close");
    expect(job.listeners.size).toBe(1);
    const afterClose = slow.writes.length;
    emitProgressFromJob(job, 3);
    setField(slow, "accepting", true);
    slow.emit("drain");
    expect(slow.writes).toHaveLength(afterClose);
    fast.emit("close");
  });
});

describe("SSE polling", () => {
  beforeEach(useFakeTimers);
  afterEach(restoreRealTimers);

  it("delivers done to a blocked polling client and clears its timers", () => {
    const status = { value: "running" };
    const ctx = pollingContext(status);
    const res = fakeRes();
    setField(res, "accepting", false);
    uiScanProgress(ctx, res, "s1");

    setField(status, "value", "completed");
    vi.advanceTimersByTime(2000);

    expect(res.writes.at(-1)).toContain("event: done");
    expect(res.ended).toBe(true);
    res.emit("close");
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("flushes the saved outcome instead of zero settled before done", () => {
  const { ctx, job, scan } = harness();
  const res = fakeRes();
  uiScanProgress(ctx, res, scan.id);
  Object.assign(scan, {
    status: "completed",
    streams: ["oss", "pi"],
    streamState: { skipped: ["pi"] },
  });
  job.listeners.forEach((listener) => {
    listener({
      type: "progress",
      data: {
        ...job.progress,
        total: 10,
        done: 10,
        perStream: {
          oss: { checked: 10, errors: 0, skipped: 0 },
          pi: { checked: 0, errors: 0, skipped: 0 },
        },
      },
    });
  });
  emitDoneToSubscribers(job, 1);
  res.emit("close");
  const last = progressWrites(res).at(-1);
  expect(last).toContain('"kind":"skipped"');
  expect(last).toContain("pi skipped");
  expect(last).not.toContain("0 of 10 settled");
});
