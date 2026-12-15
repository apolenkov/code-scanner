import { type HistoryStore, openHistory } from "@codescan/history";
import { expect, vi } from "vitest";

import {
  builder,
  createRepo,
  manifestHarness,
  REAL_SCAN_TIMEOUT_MS,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { UiProgressEvent } from "../../cache-warning/dto.js";
import { createMutableArray, type MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager, type UiRunManager } from "../run-manager.js";
import type { TrackedManifestEntry } from "../run-operations.js";
import { baseManagerOptions, openedScan, openForeignStreamRun } from "./scan-history.fixture.js";

export interface BackgroundScanContext {
  readonly manager: UiRunManager;
  readonly store: HistoryStore;
  readonly id: string;
  readonly manifest: ReturnType<typeof manifestHarness>;
  readonly pathsAtDispatch: MutableArray<readonly TrackedManifestEntry[] | undefined>;
  readonly root: string;
}

export const startBackgroundScan = async (): Promise<BackgroundScanContext> => {
  const { root, historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const pathsAtDispatch = createMutableArray<readonly TrackedManifestEntry[] | undefined>();
  const manager = createUiRunManager({
    ...baseManagerOptions(store, historyPath),
    buildDetectors: builder(undefined, () => {
      pathsAtDispatch.push(manifest.entries.values().next().value);
      return Promise.resolve({ status: "ok", findings: [] });
    }),
    ...manifest,
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: REAL_SCAN_TIMEOUT_MS,
  });
  return { manager, store, id, manifest, pathsAtDispatch, root };
};

export const reportTimings = (summary: unknown): object & Record<"totalWallMs", unknown> => {
  if (summary === null || typeof summary !== "object" || !("timings" in summary)) {
    throw new Error("expected Pi report timings in scan history");
  }
  const timings = summary.timings;
  if (timings === null || typeof timings !== "object" || !("totalWallMs" in timings)) {
    throw new Error("expected Pi report timings in scan history");
  }
  return timings;
};

export const expectBackgroundSummary = (store: HistoryStore, id: string): void => {
  const summary = store.getScan(id)?.summary;
  expect(summary).toMatchObject({
    pi: {
      piCoverage: { eligible: 0, selected: 0, checked: 0, calls: 0 },
      piProvenance: null,
    },
    timings: { piCallMs: 0 },
  });
  const timings = reportTimings(summary);
  expect(typeof timings.totalWallMs).toBe("number");
};

export const prepareRemoteProgressScan = (): {
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly owner: string;
  readonly runId: number;
} => {
  const store = openHistory(":memory:");
  store.openScan(openedScan("scan-remote"));
  store.updateProgress("scan-remote", 4, 10);
  store.finishScan("scan-remote", "completed", null, 2000);
  const { owner, runId } = openForeignStreamRun(store, {
    scanId: "scan-remote",
    stream: "pi",
    version: "pi@1",
    startedAt: 3000,
  });
  store.updateProgress("scan-remote", 5, 10, owner);
  const manager = createUiRunManager({ store });
  return { store, manager, owner, runId };
};

export const prepareForeignPollingScan = (): {
  readonly store: HistoryStore;
  readonly owner: string;
  readonly runId: number;
} => {
  vi.useFakeTimers({ now: 10_000 });
  const store = openHistory(":memory:", { now: () => Date.now() });
  store.openScan(openedScan("scan-sse"));
  store.finishScan("scan-sse", "stopped-deadline", null, 2000);
  const { owner, runId } = openForeignStreamRun(store, {
    scanId: "scan-sse",
    stream: "agw",
    version: "agw@1",
  });
  return { store, owner, runId };
};

export const pollForeignRun = async (
  store: HistoryStore,
  owner: string,
  runId: number,
): Promise<MutableArray<UiProgressEvent>> => {
  const manager = createUiRunManager({ store, pollIntervalMs: 25 });
  const events = createMutableArray<UiProgressEvent>();
  const unsubscribe = manager.subscribe("scan-sse", (event) => {
    events.push(event);
  });
  store.updateProgress("scan-sse", 5, 10, owner);
  await vi.advanceTimersByTimeAsync(25);
  store.updateProgress("scan-sse", 6, 10, owner);
  await vi.advanceTimersByTimeAsync(25);
  store.finishScanRun(runId, { owner, status: "completed", markStream: "agw" });
  store.releaseRun(owner);
  await vi.advanceTimersByTimeAsync(25);
  unsubscribe();
  return events;
};

export const startFioSelectionScan = async (): Promise<{
  readonly store: HistoryStore;
  readonly selected: MutableArray<readonly string[] | undefined>;
}> => {
  const { historyPath, repo, store } = await createRepo();
  const selected = createMutableArray<readonly string[] | undefined>();
  const manager = createUiRunManager({
    ...baseManagerOptions(store, historyPath),
    buildDetectors: (input) => {
      selected.push(input.ossTools);
      return builder()(input);
    },
  });
  const { id } = await manager.start({
    targetDir: repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  return { store, selected };
};

export const startEmptyManifestScan = async (): Promise<{
  readonly id: string;
  readonly manifest: ReturnType<typeof manifestHarness>;
}> => {
  const { historyPath, repo, store } = await createRepo([]);
  const manifest = manifestHarness();
  const manager = createUiRunManager({
    ...baseManagerOptions(store, historyPath),
    ...manifest,
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  return { id, manifest };
};
