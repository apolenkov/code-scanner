import { vi } from "vitest";

import type { CentralRun } from "../../../central/history.js";
import { createStateCell, type StateCell, updateCell } from "../../../scan-command/state-cell.js";
import type { UiProgressEvent } from "../../cache-warning/dto.js";
import { createLocalJob, type LocalJob } from "../../fs/job.js";
import { createMutableMap, type MutableMap } from "../../lifecycle/mutable-collections.js";
import type { UiRouteContext } from "../../resume/routes.js";
import { createUiScanDeps } from "../../scan-deps/scan-deps.js";

const TOTAL_FILES = 1000;

export interface ProgressHarness {
  readonly job: LocalJob;
  readonly ctx: UiRouteContext;
  readonly filesReads: () => number;
  readonly onProgress: (done: number) => void;
  readonly clock: { t: number };
  readonly scan: { id: string; status: string; streams: string[] };
}

interface ScanRouteContextInput {
  readonly job: LocalJob;
  readonly clock: { t: number };
  readonly scan: ProgressHarness["scan"];
  readonly reads: StateCell<number>;
}

const scanRouteContext = ({ job, clock, scan, reads }: ScanRouteContextInput): UiRouteContext =>
  ({
    store: {
      getScan: () => scan,
      consolidatedFiles: () => {
        updateCell(reads, (current) => current + 1);
        return [];
      },
      scanRuns: () => [],
    },
    runManager: {
      progress: () => job.progress,
      subscribe: (_id: string, listener: (event: UiProgressEvent) => void) => {
        job.listeners.add(listener);
        return () => job.listeners.delete(listener);
      },
    },
    readJsonBody: () => Promise.resolve(undefined),
    now: () => clock.t,
  }) as unknown as UiRouteContext;

const progressEmitterFor = (job: LocalJob): ((done: number) => void) => {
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
  return (done) => {
    deps.onProgress?.({
      done,
      total: TOTAL_FILES,
      pending: TOTAL_FILES - done,
      perStream: { oss: { checked: done, skipped: 0, errors: 0 } },
      phase: "scan",
    } as never);
  };
};

export const harness = (): ProgressHarness => {
  const scan = { id: "s1", status: "running", streams: ["oss"] };
  const clock = { t: 0 };
  const job = createLocalJob(() => 0);
  const reads = createStateCell(0);
  const ctx = scanRouteContext({ job, clock, scan, reads });
  return {
    job,
    ctx,
    filesReads: () => reads.get(),
    onProgress: progressEmitterFor(job),
    clock,
    scan,
  };
};

export const enableRetryAttempts = (ctx: UiRouteContext): MutableMap<string, number> => {
  const attempts = createMutableMap<string, number>();
  Object.assign(ctx.runManager ?? {}, { retryAttempts: () => attempts });
  return attempts;
};

export const pollingContext = (status: { value: string }): UiRouteContext =>
  ({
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
  }) as unknown as UiRouteContext;
