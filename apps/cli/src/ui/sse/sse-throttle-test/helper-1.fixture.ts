import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";

import { expect, vi } from "vitest";

import type { CentralRun } from "../../../central/history.js";
import { updateCell } from "../../../scan-command/state-cell.js";
import { setField, setRawField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import type { UiProgressEvent } from "../../cache-warning/dto.js";
import type { LocalJob } from "../../fs/job.js";
import { createMutableArray, type MutableArray } from "../../lifecycle/mutable-collections.js";
import type { UiRouteContext } from "../../resume/routes.js";
import { createUiScanDeps } from "../../scan-deps/scan-deps.js";
import { uiScanProgress } from "../sse.js";

type FakeRes = ServerResponse & {
  writes: MutableArray<string>;
  ended: boolean;
  /** When false, `write` reports a full socket buffer (backpressure). */
  accepting: boolean;
};

export const fakeRes = (): FakeRes => {
  const res = new EventEmitter() as unknown as FakeRes;
  setField(res, "writes", createMutableArray<string>());
  setField(res, "ended", false);
  setField(res, "accepting", true);
  setRawField(res, "writeHead", () => undefined);
  setRawField(res, "end", () => {
    setField(res, "ended", true);
  });
  setRawField(res, "write", (chunk: string) => {
    res.writes.push(chunk);
    return res.accepting;
  });
  return res;
};

export const progressWrites = (res: FakeRes): string[] =>
  res.writes.filter((chunk) => chunk.includes("event: progress"));

export function caseSetup0015(status: { value: string }): UiRouteContext {
  return {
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
}

export function caseStep0016(res: FakeRes, ctx: UiRouteContext, status: { value: string }): void {
  setField(res, "accepting", false);
  uiScanProgress(ctx, res, "s1");
  setField(status, "value", "completed");
  vi.advanceTimersByTime(2000);
  expect(res.writes.at(-1)).toContain("event: done");
  expect(res.ended).toBe(true);
  res.emit("close");
  expect(vi.getTimerCount()).toBe(0);
}

interface SplitStep0001Context {
  readonly deps: import("@codescan/core").ScanDeps;
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

function splitStep0001(splitContext: SplitStep0001Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { deps, job, ctx, reads, clock, scan } = splitContext;
  const onProgress = (done: number): void => {
    deps.onProgress?.({
      done,
      total: 1000,
      pending: 1000 - done,
      perStream: { oss: { checked: done, skipped: 0, errors: 0 } },
      phase: "scan",
    } as never);
  };
  return { job, ctx, filesReads: () => reads.get(), onProgress, clock, scan };
}

interface SplitStep0003Context {
  readonly emitProgress: (done: number) => void;
  readonly filesReads: () => number;
  readonly res: FakeRes;
  readonly listener: (event: UiProgressEvent) => void;
}

export function splitStep0003(splitContext: SplitStep0003Context): void {
  const { emitProgress, filesReads, res, listener } = splitContext;
  emitProgress(0);
  const readsAfterFirst = filesReads();
  const writesAfterFirst = res.writes.length;
  Array.from({ length: 1000 }, (_, index) => index + 1).forEach((i) => emitProgress(i));
  expect(res.writes).toHaveLength(writesAfterFirst);
  expect(filesReads()).toBe(readsAfterFirst);
  setField(res, "accepting", true);
  res.emit("drain");
  expect(progressWrites(res).at(-1)).toContain('"done":1000');
  expect(res.writes).toHaveLength(writesAfterFirst + 1);
  setField(res, "accepting", false);
  emitProgress(1001);
  listener({ type: "done", data: { status: "completed", at: 2 } });
  expect(res.writes.at(-1)).toContain("event: done");
  expect(res.ended).toBe(true);
}

interface SplitStep0004Context {
  readonly send: (done: number) => void;
  readonly fast: FakeRes;
  readonly slow: FakeRes;
  readonly slowWrites: number;
  readonly job: LocalJob;
}

function splitStep0004(splitContext: SplitStep0004Context): void {
  const { send, fast, slow, slowWrites, job } = splitContext;
  send(1);
  send(2);
  expect(progressWrites(fast).at(-1)).toContain('"done":2');
  expect(slow.writes.length).toBeGreaterThanOrEqual(slowWrites);
  slow.emit("close");
  expect(job.listeners.size).toBe(1);
  const afterClose = slow.writes.length;
  send(3);
  setField(slow, "accepting", true);
  slow.emit("drain");
  expect(slow.writes).toHaveLength(afterClose);
  fast.emit("close");
}

interface SplitStep0005Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

function splitStep0005(splitContext: SplitStep0005Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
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
  return splitStep0001({ deps, job, ctx, reads, clock, scan });
}

interface SplitStep0006Context {
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly emit: (job: LocalJob, done: number) => void;
  readonly job: LocalJob;
}

export function splitStep0006(splitContext: SplitStep0006Context): void {
  const { ctx, filesReads, emit, job } = splitContext;
  const tabs = [fakeRes(), fakeRes(), fakeRes()];
  tabs.forEach((res) => {
    uiScanProgress(ctx, res, "s1");
  });
  const baseline = filesReads();
  emit(job, 5);
  expect(filesReads() - baseline).toBe(1);
  tabs.forEach((res) => {
    {
      expect(progressWrites(res).at(-1)).toContain('"done":5');
      expect(progressWrites(res).at(-1)).toContain('"gates"');
    }
  });
  tabs.forEach((res) => {
    res.emit("close");
  });
}

export function splitStep0007(ctx: UiRouteContext, fast: FakeRes, job: LocalJob): void {
  const slow = fakeRes();
  uiScanProgress(ctx, fast, "s1");
  uiScanProgress(ctx, slow, "s1");
  setField(slow, "accepting", false);
  const slowWrites = slow.writes.length;
  const send = (done: number): void => {
    job.listeners.forEach((listener) => {
      {
        listener({
          type: "progress",
          data: { ...job.progress, done, at: done },
        });
      }
    });
  };
  splitStep0004({ send, fast, slow, slowWrites, job });
}

export function splitStep0008(
  reads: import("../../../scan-command/state-cell.js").StateCell<number>,
): never[] {
  updateCell(reads, (currentValue) => currentValue + 1);
  return [];
}

function splitStep0010(job: LocalJob, listener: (event: UiProgressEvent) => void): () => boolean {
  job.listeners.add(listener);
  return () => job.listeners.delete(listener);
}

interface SplitStep0012Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export function splitStep0012(splitContext: SplitStep0012Context): {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
} {
  const { job, ctx, reads, clock, scan } = splitContext;
  return splitStep0005({ job, ctx, reads, clock, scan });
}

export interface SplitStep0014Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0016Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0018Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0019Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0020Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0021Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0022Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0023Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0024Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0025Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0026Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0027Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

export interface SplitStep0028Context {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly reads: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

interface SplitObject0001 {
  readonly runManager: {
    readonly progress: () => LocalJob["progress"];
    readonly subscribe: (_id: string, listener: (event: UiProgressEvent) => void) => () => boolean;
  };
  readonly readJsonBody: () => Promise<unknown>;
  readonly now: () => number;
}

export function splitObject0001(job: LocalJob, clock: { t: number }): SplitObject0001 {
  return {
    runManager: {
      progress: () => job.progress,
      subscribe: (_id: string, listener: (event: UiProgressEvent) => void) => {
        return splitStep0010(job, listener);
      },
    },
    readJsonBody: () => Promise.resolve(undefined),
    now: () => clock.t,
  };
}
