import { afterEach, beforeEach, describe, it, vi } from "vitest";

import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import type { ProgressDto } from "../cache-warning/dto.js";
import type { LocalJob } from "../fs/job.js";
import { uiScanProgress } from "./sse.js";
import {
  caseSetup0015,
  caseStep0016,
  fakeRes,
  splitStep0003,
  splitStep0006,
  splitStep0007,
} from "./sse-throttle-test/helper-1.fixture.js";
import { harness, splitStep0015, splitStep0017 } from "./sse-throttle-test/helper-2.fixture.js";

describe("SSE progress coalescing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("recomputes the file table at most once per interval for a burst", () => {
    splitStep0017();
  });

  const snapshot = (done: number): ProgressDto => ({
    done,
    total: 10,
    perStream: { oss: { checked: done, skipped: 0, errors: 0 } },
    phase: { name: "scan" },
    at: 0,
  });

  const emit = (job: LocalJob, done: number): void => {
    job.listeners.forEach((listener) => {
      {
        listener({ type: "progress", data: snapshot(done) });
      }
    });
  };

  it("computes the gates once for several tabs on one periodic snapshot", () => {
    const { job, ctx, filesReads } = harness();
    splitStep0006({ ctx, filesReads, emit, job });
  });

  splitStep0015(emit);
});

describe("SSE backpressure", () => {
  it("keeps one latest snapshot for a slow client and still ends with done", () => {
    const { job, ctx, filesReads } = harness();
    const res = fakeRes();
    uiScanProgress(ctx, res, "s1");
    setField(res, "accepting", false);
    const listener = [...job.listeners][0];
    if (listener === undefined) throw new Error("no subscriber");
    const emitProgress = (done: number): void => {
      listener({
        type: "progress",
        data: { ...job.progress, done, at: done },
      });
    };

    splitStep0003({ emitProgress, filesReads, res, listener });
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
    splitStep0007(ctx, fast, job);
  });

  it("delivers done to a blocked polling client and clears its timers", () => {
    const status = { value: "running" };
    const ctx = caseSetup0015(status);
    const res = fakeRes();
    caseStep0016(res, ctx, status);
  });
});
