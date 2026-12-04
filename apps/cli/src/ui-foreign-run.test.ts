import type { HistoryStore } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { UiProgressEvent } from "./ui-dto.js";
import {
  historyProgress,
  progressChangeKey,
  scanProgressDto,
  subscribeToForeignRun,
} from "./ui-foreign-run.js";

const runningScan = {
  id: "s1",
  status: "running",
  streams: [],
  progressDone: 1,
  progressTotal: 3,
};

const fakeStore = (over: { readonly getScan?: () => unknown }): HistoryStore =>
  ({
    getScan: over.getScan ?? (() => runningScan),
    consolidatedFiles: () => [],
    lockState: () => ({ live: true }),
    scanRuns: () => [{ status: "running", finishedAt: undefined }],
  }) as unknown as HistoryStore;

afterEach(() => {
  vi.useRealTimers();
});

describe("subscribeToForeignRun", () => {
  it("does not re-emit progress while only the timestamp moves", () => {
    vi.useFakeTimers();
    let clock = 0;
    const listener = vi.fn();
    const unsubscribe = subscribeToForeignRun(
      fakeStore({}),
      "s1",
      () => (clock += 1000),
      45_000,
      1000,
      listener,
    );

    vi.advanceTimersByTime(3000);

    // `at` is the event time and changes on every poll; the dedup key must
    // ignore it, or the listener fires on every tick with identical data.
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("emits a terminal event when the scan row disappears", () => {
    vi.useFakeTimers();
    let present = true;
    const store = fakeStore({
      getScan: () => (present ? runningScan : undefined),
    });
    const listener = vi.fn();
    const unsubscribe = subscribeToForeignRun(
      store,
      "s1",
      () => 0,
      45_000,
      1000,
      listener,
    );

    present = false;
    vi.advanceTimersByTime(1000);

    // A subscriber waiting for the stream to end must not be left hanging on
    // the SSE keep-alive just because the row was deleted or expired.
    expect(listener).toHaveBeenCalledWith({
      type: "done",
      data: { status: "completed", at: 0 },
    });
    unsubscribe();
  });
});

describe("subscribeToForeignRun subscriber isolation", () => {
  it("keeps polling when a subscriber throws", () => {
    vi.useFakeTimers();
    let clock = 0;
    let done = 0;
    const throwing = (): void => {
      throw new Error("broken subscriber");
    };
    // Progress changes on every poll, so the listener really runs.
    const store = fakeStore({
      getScan: () => {
        done += 1;
        return { ...runningScan, progressDone: done };
      },
    });
    const unsubscribe = subscribeToForeignRun(
      store,
      "s1",
      () => (clock += 1000),
      45_000,
      1000,
      throwing,
    );

    // The listener runs inside setInterval: an escaping exception would
    // terminate the process instead of failing one subscriber.
    expect(() => vi.advanceTimersByTime(3000)).not.toThrow();
    unsubscribe();
  });
});

describe("historyProgress snapshot", () => {
  it("returns stored perStream and streamActivity", () => {
    const store = fakeStore({
      getScan: () => ({
        ...runningScan,
        progress: {
          perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
          streamActivity: { agw: 2000 },
        },
      }),
    });
    expect(historyProgress(store, "s1", () => 3000, 45_000)).toEqual({
      checkedByAll: 0,
      gates: {},
      done: 1,
      total: 3,
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      streamActivity: { agw: 2000 },
      phase: { name: "scan" },
      at: 3000,
    });
  });

  it("carries the file denominator when the snapshot knows it", () => {
    const store = fakeStore({
      getScan: () => ({
        ...runningScan,
        progress: {
          perStream: { oss: { checked: 26, skipped: 0, errors: 0 } },
          streamActivity: {},
          files: 26,
        },
      }),
    });
    expect(historyProgress(store, "s1", () => 3000, 45_000)).toMatchObject({
      files: 26,
    });
    const base = scanProgressDto(
      { progressDone: 1, progressTotal: 2, progress: undefined },
      0,
    );
    expect(base).not.toHaveProperty("files");
  });

  it("reads a row without a snapshot as empty coverage", () => {
    expect(historyProgress(fakeStore({}), "s1", () => 0, 45_000)).toEqual({
      checkedByAll: 0,
      gates: {},
      done: 1,
      total: 3,
      perStream: {},
      phase: { name: "scan" },
      at: 0,
    });
  });

  it("emits when counters move without done growth", () => {
    vi.useFakeTimers();
    let progress = {
      ...runningScan,
      progress: {
        perStream: { agw: { checked: 1, skipped: 1, errors: 0 } },
        streamActivity: {},
      },
    };
    const store = fakeStore({ getScan: () => progress });
    const listener = vi.fn<(event: UiProgressEvent) => void>();
    const unsubscribe = subscribeToForeignRun(
      store,
      "s1",
      () => 0,
      45_000,
      1000,
      listener,
    );
    progress = {
      ...runningScan,
      progress: {
        perStream: { agw: { checked: 2, skipped: 0, errors: 0 } },
        streamActivity: { agw: 1000 },
      },
    };
    vi.advanceTimersByTime(1000);
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0]?.[0];
    expect(event?.type).toBe("progress");
    if (event?.type === "progress") {
      expect(event.data.perStream).toEqual({
        agw: { checked: 2, skipped: 0, errors: 0 },
      });
    }
    unsubscribe();
  });

  it("includes perStream and streamActivity in the change key", () => {
    const base = scanProgressDto(
      {
        progressDone: 1,
        progressTotal: 3,
        progress: {
          perStream: { agw: { checked: 1, skipped: 1, errors: 0 } },
          streamActivity: {},
        },
      },
      0,
    );
    const moved = scanProgressDto(
      {
        progressDone: 1,
        progressTotal: 3,
        progress: {
          perStream: { agw: { checked: 2, skipped: 0, errors: 0 } },
          streamActivity: { agw: 1000 },
        },
      },
      1000,
    );
    expect(progressChangeKey(moved)).not.toBe(progressChangeKey(base));
  });
});
