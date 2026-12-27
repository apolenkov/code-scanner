import type { HistoryStore } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell, updateCell } from "../../state/state-cell.js";
import type { UiProgressEvent } from "../contract/dto.js";
import {
  historyProgress,
  progressChangeKey,
  scanProgressDto,
  subscribeToForeignRun,
} from "./foreign-run.js";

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

const createRunningProgressCell = (progress: {
  readonly perStream: Readonly<
    Record<string, { checked: number; skipped: number; errors: number }>
  >;
  readonly streamActivity: Readonly<Record<string, number>>;
}) => createStateCell({ ...runningScan, progress });

const subscribeToProgressCell = (
  progress: ReturnType<typeof createRunningProgressCell>,
  listener: (event: UiProgressEvent) => void,
): (() => void) =>
  subscribeToForeignRun({
    store: fakeStore({ getScan: () => progress.get() }),
    scanId: "s1",
    now: () => 0,
    staleMs: 45_000,
    pollIntervalMs: 1000,
    listener: listener,
  });

const testDoesNotReEmitTimestamp = (): void => {
  vi.useFakeTimers();
  const clock = createStateCell(0);
  const listener = vi.fn();
  const unsubscribe = subscribeToForeignRun({
    store: fakeStore({}),
    scanId: "s1",
    now: () => updateCell(clock, (currentValue) => currentValue + 1000),
    staleMs: 45_000,
    pollIntervalMs: 1000,
    listener: listener,
  });

  vi.advanceTimersByTime(3000);

  // `at` is the event time and changes on every poll; the dedup key must
  // ignore it, or the listener fires on every tick with identical data.
  expect(listener).not.toHaveBeenCalled();
  unsubscribe();
};

const testEmitsTerminalOnRowDisappear = (): void => {
  vi.useFakeTimers();
  const present = createStateCell(true);
  const store = fakeStore({
    getScan: () => (present.get() ? runningScan : undefined),
  });
  const listener = vi.fn();
  const unsubscribe = subscribeToForeignRun({
    store: store,
    scanId: "s1",
    now: () => 0,
    staleMs: 45_000,
    pollIntervalMs: 1000,
    listener: listener,
  });

  setCell(present, false);
  vi.advanceTimersByTime(1000);

  // A subscriber waiting for the stream to end must not be left hanging on
  // the SSE keep-alive just because the row was deleted or expired.
  expect(listener).toHaveBeenCalledWith({
    type: "done",
    data: { status: "completed", at: 0 },
  });
  unsubscribe();
};

const testKeepsPollingOnThrowingSubscriber = (): void => {
  vi.useFakeTimers();
  const clock = createStateCell(0);
  const done = createStateCell(0);
  const throwing = (): void => {
    throw new Error("broken subscriber");
  };
  // Progress changes on every poll, so the listener really runs.
  const store = fakeStore({
    getScan: () => {
      updateCell(done, (currentValue) => currentValue + 1);
      return { ...runningScan, progressDone: done.get() };
    },
  });
  const unsubscribe = subscribeToForeignRun({
    store: store,
    scanId: "s1",
    now: () => updateCell(clock, (currentValue) => currentValue + 1000),
    staleMs: 45_000,
    pollIntervalMs: 1000,
    listener: throwing,
  });

  // The listener runs inside setInterval: an escaping exception would
  // terminate the process instead of failing one subscriber.
  expect(() => vi.advanceTimersByTime(3000)).not.toThrow();
  unsubscribe();
};

const testReturnsStoredSnapshot = (): void => {
  const store = fakeStore({
    getScan: () => ({
      ...runningScan,
      progress: {
        perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
        streamActivity: { agw: 2000 },
      },
    }),
  });
  expect(historyProgress(store, "s1", { now: () => 3000, staleMs: 45_000 })).toEqual({
    checkedByAll: 0,
    gates: {},
    done: 1,
    total: 3,
    perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
    streamActivity: { agw: 2000 },
    phase: { name: "scan" },
    at: 3000,
  });
};

const testCarriesFileDenominator = (): void => {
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
  expect(historyProgress(store, "s1", { now: () => 3000, staleMs: 45_000 })).toMatchObject({
    files: 26,
  });
  const base = scanProgressDto({ progressDone: 1, progressTotal: 2, progress: undefined }, 0);
  expect(base).not.toHaveProperty("files");
};

const testReadsEmptySnapshot = (): void => {
  expect(historyProgress(fakeStore({}), "s1", { now: () => 0, staleMs: 45_000 })).toEqual({
    checkedByAll: 0,
    gates: {},
    done: 1,
    total: 3,
    perStream: {},
    phase: { name: "scan" },
    at: 0,
  });
};

const testEmitsWhenCountersMove = (): void => {
  vi.useFakeTimers();
  const progress = createRunningProgressCell({
    perStream: { agw: { checked: 1, skipped: 1, errors: 0 } },
    streamActivity: {},
  });
  const listener = vi.fn<(event: UiProgressEvent) => void>();
  const unsubscribe = subscribeToProgressCell(progress, listener);
  setCell(progress, {
    ...runningScan,
    progress: {
      perStream: { agw: { checked: 2, skipped: 0, errors: 0 } },
      streamActivity: { agw: 1000 },
    },
  });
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
};

const testIncludesChangeKeyFields = (): void => {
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
};

describe("subscribeToForeignRun", () => {
  it("does not re-emit progress while only the timestamp moves", testDoesNotReEmitTimestamp);

  it("emits a terminal event when the scan row disappears", testEmitsTerminalOnRowDisappear);
});

describe("subscribeToForeignRun subscriber isolation", () => {
  it("keeps polling when a subscriber throws", testKeepsPollingOnThrowingSubscriber);
});

describe("historyProgress snapshot", () => {
  it("returns stored perStream and streamActivity", testReturnsStoredSnapshot);

  it("carries the file denominator when the snapshot knows it", testCarriesFileDenominator);

  it("reads a row without a snapshot as empty coverage", testReadsEmptySnapshot);

  it("emits when counters move without done growth", testEmitsWhenCountersMove);

  it("includes perStream and streamActivity in the change key", testIncludesChangeKeyFields);
});

it("keeps checked ledger rows checked under a live lease with stale skips", () => {
  const store = fakeStore({
    getScan: () => ({
      ...runningScan,
      streams: ["pi"],
      progress: { perStream: { pi: { checked: 0, skipped: 1, errors: 0 } } },
    }),
  });
  Object.assign(store, {
    consolidatedFiles: () => [
      { path: "a.ts", verdict: "clean", streams: new Map([["pi", "checked"]]) },
    ],
  });
  expect(historyProgress(store, "s1", { now: () => 0, staleMs: 45_000 })?.perStream.pi).toEqual({
    checked: 1,
    skipped: 0,
    errors: 0,
  });
});
