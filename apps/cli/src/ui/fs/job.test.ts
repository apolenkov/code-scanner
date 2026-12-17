import type * as codescanCore from "@codescan/core";
import type { ScanDeps } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import type { CentralRun } from "../../central/history.js";
import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import type { UiProgressEvent } from "../cache-warning/dto.js";
import { createMutableArray, type MutableArray } from "../lifecycle/mutable-collections.js";
import { createUiScanDeps } from "../scan-deps/scan-deps.js";
import { createLocalJob, executeUiJob, type LocalJob } from "./job.js";

const coreMock = vi.hoisted(() => ({ runScan: vi.fn() }));

vi.mock("@codescan/core", async (importOriginal) => {
  const mod = await importOriginal<typeof codescanCore>();
  coreMock.runScan.mockImplementation(mod.runScan);
  return { ...mod, runScan: coreMock.runScan };
});

const collectEvents = (job: LocalJob): MutableArray<UiProgressEvent> => {
  const events = createMutableArray<UiProgressEvent>();
  job.listeners.add((event) => {
    events.push(event);
  });
  return events;
};

interface JobFixtureInput {
  readonly central: CentralRun;
  readonly job: LocalJob;
  readonly now: () => number;
  readonly deps?: ScanDeps;
}

const jobFixture = ({ central, job, now, deps = {} as never }: JobFixtureInput) => ({
  id: "s1",
  central,
  job,
  jobs: new Map([["s1", job]]),
  built: {
    detectors: [],
    close: () => Promise.resolve(),
  },
  store: {
    getScan: () => ({ id: "s1", status: "running" }),
  } as unknown as HistoryStore,
  config: {} as never,
  deps,
  now,
});

const scanDepsOf = (central: CentralRun, job: LocalJob, now: () => number): ScanDeps =>
  createUiScanDeps({
    config: { cacheEnabled: false, streams: [] } as never,
    cacheDir: "/tmp",
    built: { detectors: [], close: () => Promise.resolve() },
    central,
    controller: new AbortController(),
    job,
    scanId: "s1",
    now,
    completed: new Map(),
    entries: [],
  });

const runProgressBurst = (deps: ScanDeps): Promise<{ status: string }> => {
  Array.from({ length: 5 }, (_, index) => index + 1).forEach((done) => {
    deps.onProgress?.({
      done,
      total: 5,
      pending: 5 - done,
      perStream: {},
      phase: "scan",
    } as never);
  });
  return Promise.resolve({ status: "completed" });
};

const initialProgress = {
  done: 0,
  total: 2,
  pending: 2,
  perStream: {
    agw: { checked: 0, skipped: 0, errors: 0 },
    pi: { checked: 0, skipped: 0, errors: 0 },
    oss: { checked: 0, skipped: 0, errors: 0 },
  },
  phase: "scan",
} as const;

describe("executeUiJob terminal status", () => {
  it("reports the real scan status when persisting the finish throws", async () => {
    const now = (): number => 1;
    const job = createLocalJob(now);
    const events = collectEvents(job);
    coreMock.runScan.mockResolvedValueOnce({ status: "completed" });
    const central = {
      // Ownership loss on a write is exactly the case where the status must
      // already reflect the finished scan.
      finish: vi.fn(() => {
        throw new Error("ownership lost");
      }),
      close: vi.fn(),
    } as unknown as CentralRun;

    await executeUiJob(jobFixture({ central, job, now }));

    const status = events.find((event) => event.type === "done")?.data.status;
    expect(status).toBe("completed");
  });
});

describe("executeUiJob progress flush", () => {
  it("delivers the held final progress snapshot before done", async () => {
    const now = (): number => 1;
    const job = createLocalJob(now);
    const events = collectEvents(job);
    const central = {
      onProgress: vi.fn(),
      finish: vi.fn(),
      close: vi.fn(),
    } as unknown as CentralRun;
    const deps = scanDepsOf(central, job, now);
    // A burst inside one window: only the first event is emitted at once.
    coreMock.runScan.mockImplementationOnce(() => runProgressBurst(deps));

    await executeUiJob(jobFixture({ central, job, now, deps }));

    const types = events.map((event) => event.type);
    expect(types.at(-1)).toBe("done");
    const lastProgress = events.findLast((event) => event.type === "progress");
    expect(lastProgress?.data).toMatchObject({ done: 5, total: 5 });
    expect(types.lastIndexOf("progress")).toBe(types.length - 2);
  });
});

describe("createUiScanDeps progress", () => {
  it("exposes streamActivity after a stream moves", () => {
    const at = createStateCell(1000);
    const job = createLocalJob(() => at.get());
    const central = { onProgress: vi.fn() } as unknown as CentralRun;
    const deps = scanDepsOf(central, job, () => at.get());
    deps.onProgress?.({ ...initialProgress });
    expect(job.progress.streamActivity).toBeUndefined();
    setCell(at, 2000);
    deps.onProgress?.({
      ...initialProgress,
      done: 1,
      pending: 1,
      perStream: {
        agw: { checked: 1, skipped: 0, errors: 0 },
        pi: { checked: 0, skipped: 0, errors: 0 },
        oss: { checked: 0, skipped: 0, errors: 0 },
      },
    });
    expect(job.progress.streamActivity).toEqual({ agw: 2000 });
  });
});
