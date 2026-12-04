import type { HistoryStore } from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import type { CentralRun } from "./central-history.js";
import type { UiProgressEvent } from "./ui-dto.js";
import { createLocalJob, executeUiJob } from "./ui-job.js";
import { createUiScanDeps } from "./ui-scan-deps.js";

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
    const events: UiProgressEvent[] = [];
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
    });

    const status = events.find((event) => event.type === "done")?.data.status;
    expect(status).toBe("completed");
  });
});

describe("executeUiJob progress flush", () => {
  it("delivers the held final progress snapshot before done", async () => {
    const now = (): number => 1;
    const job = createLocalJob(now);
    const events: UiProgressEvent[] = [];
    job.listeners.add((event) => {
      events.push(event);
    });
    const central = {
      onProgress: vi.fn(),
      finish: vi.fn(),
      close: vi.fn(),
    } as unknown as CentralRun;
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
    // A burst inside one window: only the first event is emitted at once.
    coreMock.runScan.mockImplementationOnce(() => {
      for (let done = 1; done <= 5; done += 1) {
        deps.onProgress?.({
          done,
          total: 5,
          pending: 5 - done,
          perStream: {},
          phase: "scan",
        } as never);
      }
      return Promise.resolve({ status: "completed" });
    });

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

    const types = events.map((event) => event.type);
    expect(types.at(-1)).toBe("done");
    const lastProgress = events.findLast((event) => event.type === "progress");
    expect(lastProgress?.data).toMatchObject({ done: 5, total: 5 });
    expect(types.lastIndexOf("progress")).toBe(types.length - 2);
  });
});

describe("createUiScanDeps progress", () => {
  it("exposes streamActivity after a stream moves", () => {
    let at = 1000;
    const job = createLocalJob(() => at);
    const central = { onProgress: vi.fn() } as unknown as CentralRun;
    const deps = createUiScanDeps({
      config: { cacheEnabled: false, streams: [] } as never,
      cacheDir: "/tmp",
      built: { detectors: [], close: () => Promise.resolve() },
      central,
      controller: new AbortController(),
      job,
      scanId: "s1",
      now: () => at,
      completed: new Map(),
      entries: [],
    });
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
    deps.onProgress?.({ ...base });
    expect(job.progress.streamActivity).toBeUndefined();
    at = 2000;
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
  });
});
