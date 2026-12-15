import type { HistoryStore } from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import type { CentralRun } from "../../central/history.js";
import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import type { UiProgressEvent } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { createUiScanDeps } from "../scan-deps/scan-deps.js";
import { createLocalJob, executeUiJob } from "./job.js";

const coreMock = vi.hoisted(() => ({ runScan: vi.fn() }));

vi.mock("@codescan/core", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@codescan/core")>();
  coreMock.runScan.mockImplementation(mod.runScan);
  return { ...mod, runScan: coreMock.runScan };
});

describe("executeUiJob terminal status", () => {
  it("reports the real scan status when persisting the finish throws", async () => {
    const now = (): number => 1;
    const job = createLocalJob(now);
    const events = createMutableArray<UiProgressEvent>();
    job.listeners.add((event) => {
      events.push(event);
    });

    coreMock.runScan.mockResolvedValueOnce({ status: "completed" });

    const central = {
      // Ownership loss on a write is exactly the case where the status must
      // already reflect the finished scan.
      finish: vi.fn(() => {
        throw new Error("ownership lost");
      }),
      close: vi.fn(),
    } as unknown as CentralRun;

    await executeUiJob({
      ...splitObject0001(central, job, now),
    });

    splitStep0024(events);
  });
});

describe("executeUiJob progress flush", () => {
  it("delivers the held final progress snapshot before done", async () => {
    const now = (): number => 1;
    const job = createLocalJob(now);
    const events = createMutableArray<UiProgressEvent>();
    job.listeners.add((event) => {
      events.push(event);
    });
    const central = {
      onProgress: vi.fn(),
      finish: vi.fn(),
      close: vi.fn(),
    } as unknown as CentralRun;
    await splitStep0010({ central, job, now, events });
  });
});

describe("createUiScanDeps progress", () => {
  it("exposes streamActivity after a stream moves", () => {
    const at = createStateCell(1000);
    const job = createLocalJob(() => at.get());
    const central = { onProgress: vi.fn() } as unknown as CentralRun;
    const deps = createUiScanDeps({
      config: { cacheEnabled: false, streams: [] } as never,
      cacheDir: "/tmp",
      built: { detectors: [], close: () => Promise.resolve() },
      central,
      controller: new AbortController(),
      job,
      scanId: "s1",
      now: () => at.get(),
      completed: new Map(),
      entries: [],
    });
    splitStep0006(deps, job, at);
  });
});

function splitStep0001(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  const status = events.find((event) => event.type === "done")?.data.status;
  expect(status).toBe("completed");
}

function splitStep0002(deps: import("@codescan/core").ScanDeps): Promise<{ status: string }> {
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
}

interface SplitStep0003Context {
  readonly deps: import("@codescan/core").ScanDeps;
  readonly base: {
    readonly done: 0;
    readonly total: 2;
    readonly pending: 2;
    readonly perStream: {
      readonly agw: { readonly checked: 0; readonly skipped: 0; readonly errors: 0 };
      readonly pi: { readonly checked: 0; readonly skipped: 0; readonly errors: 0 };
      readonly oss: { readonly checked: 0; readonly skipped: 0; readonly errors: 0 };
    };
    readonly phase: "scan";
  };
  readonly job: import("./job.js").LocalJob;
  readonly at: import("../../scan-command/state-cell.js").StateCell<number>;
}
function splitStep0003(splitContext: SplitStep0003Context): void {
  const { deps, base, job, at } = splitContext;
  deps.onProgress?.({ ...base });
  expect(job.progress.streamActivity).toBeUndefined();
  setCell(at, 2000);
  deps.onProgress?.({
    ...base,
    done: 1,
    pending: 1,
    perStream: {
      agw: { checked: 1, skipped: 0, errors: 0 },
      pi: { checked: 0, skipped: 0, errors: 0 },
      oss: { checked: 0, skipped: 0, errors: 0 },
    },
  });
  expect(job.progress.streamActivity).toEqual({ agw: 2000 });
}

function splitStep0004(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0001(events);
}

function splitStep0005(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  const types = events.map((event) => event.type);
  expect(types.at(-1)).toBe("done");
  const lastProgress = events.findLast((event) => event.type === "progress");
  expect(lastProgress?.data).toMatchObject({ done: 5, total: 5 });
  expect(types.lastIndexOf("progress")).toBe(types.length - 2);
}

function splitStep0006(
  deps: import("@codescan/core").ScanDeps,
  job: import("./job.js").LocalJob,
  at: import("../../scan-command/state-cell.js").StateCell<number>,
): void {
  const base = {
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
  splitStep0003({ deps, base, job, at });
}

function splitStep0007(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0004(events);
}

interface SplitStep0008Context {
  readonly central: CentralRun;
  readonly job: import("./job.js").LocalJob;
  readonly deps: import("@codescan/core").ScanDeps;
  readonly now: () => number;
  readonly events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>;
}
async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { central, job, deps, now, events } = splitContext;
  await executeUiJob({
    id: "s1",
    central,
    job,
    jobs: new Map([["s1", job]]),
    built: { detectors: [], close: () => Promise.resolve() },
    store: {
      getScan: () => ({ id: "s1", status: "running" }),
    } as unknown as HistoryStore,
    config: {} as never,
    deps,
    now,
  });
  splitStep0005(events);
}

function splitStep0009(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0007(events);
}

interface SplitStep0010Context {
  readonly central: CentralRun;
  readonly job: import("./job.js").LocalJob;
  readonly now: () => number;
  readonly events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>;
}
async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { central, job, now, events } = splitContext;
  const deps = createUiScanDeps({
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
  coreMock.runScan.mockImplementationOnce(() => {
    return splitStep0002(deps);
  });
  await splitStep0008({ central, job, deps, now, events });
}

function splitStep0011(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0009(events);
}

function splitStep0012(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0011(events);
}

function splitStep0013(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0012(events);
}

function splitStep0014(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0013(events);
}

function splitStep0015(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0014(events);
}

function splitStep0016(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0015(events);
}

function splitStep0017(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0016(events);
}

function splitStep0018(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0017(events);
}

function splitStep0019(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0018(events);
}

function splitStep0020(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0019(events);
}

function splitStep0021(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0020(events);
}

function splitStep0022(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0021(events);
}

function splitStep0023(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0022(events);
}

function splitStep0024(
  events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>,
): void {
  splitStep0023(events);
}

function splitObject0001(central: CentralRun, job: import("./job.js").LocalJob, now: () => number) {
  return {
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
    deps: {} as never,
    now,
  };
}
