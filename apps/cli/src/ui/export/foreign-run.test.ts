import type { HistoryStore } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell, updateCell } from "../../scan-command/state-cell.js";
import type { UiProgressEvent } from "../cache-warning/dto.js";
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

describe("subscribeToForeignRun", () => {
  caseStep0001();
  caseStep0002();
});

describe("subscribeToForeignRun subscriber isolation", () => {
  it("keeps polling when a subscriber throws", () => {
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
  });
});

describe("historyProgress snapshot", () => {
  it("returns stored perStream and streamActivity", () => {
    splitStep0006();
  });

  it("carries the file denominator when the snapshot knows it", () => {
    splitStep0003();
  });

  it("reads a row without a snapshot as empty coverage", () => {
    expect(historyProgress(fakeStore({}), "s1", { now: () => 0, staleMs: 45_000 })).toEqual({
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
    splitStep0004();
  });

  it("includes perStream and streamActivity in the change key", () => {
    const base = caseSetup0004();
    const moved = caseSetup0005();
    caseStep0006(moved, base);
  });
});

function caseSetup0004(): import("../cache-warning/dto.js").ProgressDto {
  return scanProgressDto(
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
}

function caseSetup0005(): import("../cache-warning/dto.js").ProgressDto {
  return scanProgressDto(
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
}

function caseStep0006(
  moved: import("../cache-warning/dto.js").ProgressDto,
  base: import("../cache-warning/dto.js").ProgressDto,
): void {
  expect(progressChangeKey(moved)).not.toBe(progressChangeKey(base));
}

function caseStep0001(): void {
  it("does not re-emit progress while only the timestamp moves", () => {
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
  });
}

function caseStep0002(): void {
  it("emits a terminal event when the scan row disappears", () => {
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
  });
}

function splitStep0001(
  listener: import("vitest").Mock<(event: UiProgressEvent) => void>,
  unsubscribe: () => void,
): void {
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
}

function splitStep0002(
  store: HistoryStore,
  listener: import("vitest").Mock<(event: UiProgressEvent) => void>,
  progress: import("../../scan-command/state-cell.js").StateCell<{
    progress: {
      perStream: { agw: { checked: number; skipped: number; errors: number } };
      streamActivity: Readonly<Record<string, number>>;
    };
    id: string;
    status: string;
    streams: never[];
    progressDone: number;
    progressTotal: number;
  }>,
): void {
  splitStep0007(store, listener, progress);
}

function splitStep0003(): void {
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
}

function splitStep0004(): void {
  vi.useFakeTimers();
  const progress = createStateCell({
    ...runningScan,
    progress: {
      perStream: { agw: { checked: 1, skipped: 1, errors: 0 } },
      streamActivity: {},
    },
  });
  const store = fakeStore({ getScan: () => progress.get() });
  const listener = vi.fn<(event: UiProgressEvent) => void>();
  splitStep0002(store, listener, progress);
}

function splitStep0005(store: HistoryStore): void {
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
}

function splitStep0006(): void {
  const store = fakeStore({
    getScan: () => ({
      ...runningScan,
      progress: {
        perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
        streamActivity: { agw: 2000 },
      },
    }),
  });
  splitStep0005(store);
}

function splitStep0007(
  store: HistoryStore,
  listener: import("vitest").Mock<(event: UiProgressEvent) => void>,
  progress: SplitType0001,
): void {
  const unsubscribe = subscribeToForeignRun({
    store: store,
    scanId: "s1",
    now: () => 0,
    staleMs: 45_000,
    pollIntervalMs: 1000,
    listener: listener,
  });
  setCell(progress, {
    ...runningScan,
    progress: {
      perStream: { agw: { checked: 2, skipped: 0, errors: 0 } },
      streamActivity: { agw: 1000 },
    },
  });
  splitStep0001(listener, unsubscribe);
}

type SplitType0001 = import("../../scan-command/state-cell.js").StateCell<{
  progress: {
    perStream: { agw: { checked: number; skipped: number; errors: number } };
    streamActivity: Readonly<Record<string, number>>;
  };
  id: string;
  status: string;
  streams: never[];
  progressDone: number;
  progressTotal: number;
}>;
