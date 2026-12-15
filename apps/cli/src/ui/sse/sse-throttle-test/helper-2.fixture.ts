import { expect, it, vi } from "vitest";

import { createStateCell } from "../../../scan-command/state-cell.js";
import { setField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import { createLocalJob, type LocalJob } from "../../fs/job.js";
import { createMutableMap } from "../../lifecycle/mutable-collections.js";
import type { UiRouteContext } from "../../resume/routes.js";
import { flushUiRunProgress } from "../../scan-deps/scan-deps.js";
import { uiScanProgress } from "../sse.js";
import type {
  SplitStep0014Context,
  SplitStep0016Context,
  SplitStep0018Context,
  SplitStep0019Context,
  SplitStep0020Context,
  SplitStep0021Context,
  SplitStep0022Context,
  SplitStep0023Context,
  SplitStep0024Context,
  SplitStep0025Context,
  SplitStep0026Context,
  SplitStep0027Context,
  SplitStep0028Context,
} from "./helper-1.fixture.js";
import {
  fakeRes,
  progressWrites,
  splitObject0001,
  splitStep0008,
  splitStep0012,
} from "./helper-1.fixture.js";

export const harness = (): {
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
  const reads = createStateCell(0);
  const ctx = {
    store: {
      getScan: () => scan,
      consolidatedFiles: () => {
        return splitStep0008(reads);
      },
      scanRuns: () => [],
    },
    ...splitObject0001(job, clock),
  } as unknown as UiRouteContext;
  return splitStep0028({ job, ctx, reads, clock, scan });
};

function splitStep0002(): void {
  it("flushes the pending snapshot before the terminal event", () => {
    const { job, ctx, onProgress } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    onProgress(1);
    onProgress(2);
    onProgress(3);

    flushUiRunProgress(job);
    job.listeners.forEach((listener) => {
      {
        listener({ type: "done", data: { status: "completed", at: 1 } });
      }
    });

    const tail = res.writes.slice(-2);
    expect(tail[0]).toContain('"done":3');
    expect(tail[1]).toContain("event: done");
    expect(res.ended).toBe(true);
    // No timer may fire a write on the ended response.
    const count = res.writes.length;
    vi.advanceTimersByTime(5000);
    expect(res.writes).toHaveLength(count);
  });
}

function splitStep0009(emit: (job: LocalJob, done: number) => void): void {
  const { job, ctx, filesReads } = harness();
  const live = fakeRes();
  const slow = fakeRes();
  uiScanProgress(ctx, live, "s1");
  uiScanProgress(ctx, slow, "s1");
  setField(slow, "accepting", false);
  emit(job, 5);
  emit(job, 6);
  const cached = filesReads();
  setField(slow, "accepting", true);
  slow.emit("drain");
  expect(filesReads() - cached).toBe(1);
  expect(progressWrites(slow).at(-1)).toContain('"done":6');
  live.emit("close");
  slow.emit("close");
}

function splitStep0011(emit: (job: LocalJob, done: number) => void): void {
  it("recomputes the gates at once when the scan status changes", () => {
    const { job, ctx, filesReads, scan } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    emit(job, 5);
    const cached = filesReads();
    setField(scan, "status", "completed");
    emit(job, 5);
    expect(filesReads() - cached).toBe(1);
    res.emit("close");
  });
  it("never serves the flush before done from the cache", () => {
    splitStep0009(emit);
  });
  splitStep0002();
}

function splitStep0013(emit: (job: LocalJob, done: number) => void): void {
  it("recomputes the gates at once when the retry attempt changes", () => {
    const { job, ctx, filesReads } = harness();
    const attempts = createMutableMap<string, number>();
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
  splitStep0011(emit);
}

function splitStep0014(splitContext: SplitStep0014Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0012({ job, ctx, reads, clock, scan });
}

export function splitStep0015(emit: (job: LocalJob, done: number) => void): void {
  it("recomputes the gates once the 1 s window has passed", () => {
    const { job, ctx, filesReads, clock } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    const baseline = filesReads();
    emit(job, 5);
    setField(clock, "t", 999);
    emit(job, 5);
    expect(filesReads() - baseline).toBe(1);

    setField(clock, "t", 1000);
    emit(job, 5);
    expect(filesReads() - baseline).toBe(2);
    res.emit("close");
  });
  splitStep0013(emit);
}

function splitStep0016(splitContext: SplitStep0016Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0014({ job, ctx, reads, clock, scan });
}

export function splitStep0017(): void {
  const { ctx, filesReads, onProgress } = harness();
  const res = fakeRes();
  uiScanProgress(ctx, res, "s1");
  const baseline = filesReads();
  expect(baseline).toBe(1);
  Array.from({ length: 1000 }, (_, index) => index + 1).forEach((i) => onProgress(i));
  expect(filesReads() - baseline).toBeLessThanOrEqual(1);
  vi.advanceTimersByTime(1000);
  vi.advanceTimersByTime(1000);
  expect(filesReads() - baseline).toBeLessThanOrEqual(2);
  const last = progressWrites(res).at(-1) ?? "";
  expect(last).toContain('"done":1000');
  res.emit("close");
}

function splitStep0018(splitContext: SplitStep0018Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0016({ job, ctx, reads, clock, scan });
}

function splitStep0019(splitContext: SplitStep0019Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0018({ job, ctx, reads, clock, scan });
}

function splitStep0020(splitContext: SplitStep0020Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0019({ job, ctx, reads, clock, scan });
}

function splitStep0021(splitContext: SplitStep0021Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0020({ job, ctx, reads, clock, scan });
}

function splitStep0022(splitContext: SplitStep0022Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0021({ job, ctx, reads, clock, scan });
}

function splitStep0023(splitContext: SplitStep0023Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0022({ job, ctx, reads, clock, scan });
}

function splitStep0024(splitContext: SplitStep0024Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0023({ job, ctx, reads, clock, scan });
}

function splitStep0025(splitContext: SplitStep0025Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0024({ job, ctx, reads, clock, scan });
}

function splitStep0026(splitContext: SplitStep0026Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0025({ job, ctx, reads, clock, scan });
}

function splitStep0027(splitContext: SplitStep0027Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0026({ job, ctx, reads, clock, scan });
}

function splitStep0028(splitContext: SplitStep0028Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0027({ job, ctx, reads, clock, scan });
}
