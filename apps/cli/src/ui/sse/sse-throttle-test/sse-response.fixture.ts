import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";

import { setField, setRawField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import type { ProgressDto, UiProgressEvent } from "../../cache-warning/dto.js";
import type { LocalJob } from "../../fs/job.js";
import { createMutableArray, type MutableArray } from "../../lifecycle/mutable-collections.js";

export type FakeSseResponse = ServerResponse & {
  writes: MutableArray<string>;
  ended: boolean;
  /** When false, `write` reports a full socket buffer (backpressure). */
  accepting: boolean;
};

export const fakeRes = (): FakeSseResponse => {
  const res = new EventEmitter() as unknown as FakeSseResponse;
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

export const progressWrites = (res: FakeSseResponse): string[] =>
  res.writes.filter((chunk) => chunk.includes("event: progress"));

export const progressSnapshot = (done: number): ProgressDto => ({
  done,
  total: 10,
  perStream: { oss: { checked: done, skipped: 0, errors: 0 } },
  phase: { name: "scan" },
  at: 0,
});

export const emitProgressSnapshot = (job: LocalJob, done: number): void => {
  job.listeners.forEach((listener) => {
    listener({ type: "progress", data: progressSnapshot(done) });
  });
};

export const liveProgressEvent = (job: LocalJob, done: number): UiProgressEvent => ({
  type: "progress",
  data: { ...job.progress, done, at: done },
});

export const emitProgressFromJob = (job: LocalJob, done: number): void => {
  job.listeners.forEach((listener) => {
    listener(liveProgressEvent(job, done));
  });
};

export const emitDoneToSubscribers = (job: LocalJob, at: number): void => {
  job.listeners.forEach((listener) => {
    listener({ type: "done", data: { status: "completed", at } });
  });
};
