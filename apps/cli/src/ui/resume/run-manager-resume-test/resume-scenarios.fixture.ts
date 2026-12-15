import type { HistoryStore, ScanRecord } from "@codescan/history";
import { expect, vi } from "vitest";

import {
  builder,
  createRepo,
  deferred,
  env,
  manifestHarness,
  preflightDeps,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray, type MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager, type UiRunManager } from "../run-manager.js";
import {
  blockedGroupScan,
  type BlockedGroupState,
  createStoppedScanTracking,
  piVersionedAbortingDetectors,
  stoppedScanDetectors,
  type StoppedScanTracking,
} from "./resume-detectors.fixture.js";
import { commitExtraTrackedFile } from "./resume-repo-operations.fixture.js";

export interface CompletedDriftScan {
  readonly repo: string;
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly scanned: { readonly paths: MutableArray<string> };
  readonly id: string;
}

export interface StoppedTrackedScan {
  readonly repo: string;
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly id: string;
  readonly tracking: StoppedScanTracking;
}

export interface InterruptedScan {
  readonly historyPath: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly id: string;
  readonly agwPaths: MutableArray<string>;
}

export interface BlockedSnapshotScan {
  readonly historyPath: string;
  readonly repo: string;
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly id: string;
}

export interface PreDefaultPiScan {
  readonly repo: string;
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly id: string;
  readonly piSuffix: { value: string };
  readonly before: ScanRecord | undefined;
}

/** Starts a single AGW scan and waits until the first file is scanned. */
export const startCompletedDriftScan = async (): Promise<CompletedDriftScan> => {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const scanned = { paths: createMutableArray<string>() };
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder((_, path) => scanned.paths.push(path)),
    ...manifest,
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  return { repo, store, manager, scanned, id };
};

/** Runs an AGW scan until its first file aborts, then stops it manually. */
export const startStoppedTrackedScan = async (): Promise<StoppedTrackedScan> => {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const tracking = createStoppedScanTracking();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifest,
    buildDetectors: stoppedScanDetectors(tracking),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await tracking.started.promise;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  return { repo, store, manager, id, tracking };
};

/** Starts an AGW scan, aborts zz-last.ts, and stops after source.ts commits. */
export const startInterruptedScan = async (): Promise<InterruptedScan> => {
  const { historyPath, repo, store } = await createRepo();
  await commitExtraTrackedFile(repo);
  const started = deferred();
  const blocked: BlockedGroupState = { once: false };
  const agwPaths = createMutableArray<string>();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifestHarness(),
    buildDetectors: builder(undefined, blockedGroupScan(started, blocked, agwPaths)),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  await vi.waitFor(() => expect(store.completedKeys(id).size).toBe(1), {
    timeout: 5000,
  });
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  return { historyPath, repo, store, manager, id, agwPaths };
};

/** Starts an AGW scan and stops it after zz-last.ts aborts without a key. */
export const startBlockedSnapshotScan = async (): Promise<BlockedSnapshotScan> => {
  const { historyPath, repo, store } = await createRepo();
  await commitExtraTrackedFile(repo);
  const started = deferred();
  const blocked: BlockedGroupState = { once: false };
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifestHarness(),
    buildDetectors: builder(undefined, blockedGroupScan(started, blocked)),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  await vi.waitFor(() => expect(store.completedKeys(id).size).toBe(1), {
    timeout: 5000,
  });
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  return { historyPath, repo, store, manager, id };
};

/** Starts a stopped Pi+AGW scan recorded before the +batch Pi suffix. */
export const startPreDefaultPiScan = async (): Promise<PreDefaultPiScan> => {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const piSuffix = { value: "" };
  const started = deferred();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifest,
    buildDetectors: piVersionedAbortingDetectors(piSuffix, started),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["pi", "agw"] });
  await started.promise;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  const before = store.getScan(id);
  expect(before?.request?.detectors).toContain("pi@test-v1");
  return { repo, store, manager, id, piSuffix, before };
};

export const expectStoredScanUnchanged = (scenario: PreDefaultPiScan): void => {
  const { store, id, before } = scenario;
  const after = store.getScan(id);
  expect(after?.configHash).toBe(before?.configHash);
  expect(after?.request).toEqual(before?.request);
  expect(after?.status).toBe("stopped-manual");
};

export const waitForAddedRunCompleted = async (store: HistoryStore, id: string): Promise<void> => {
  await vi.waitFor(
    () => {
      if (store.scanRuns(id)[1]?.status !== "completed") {
        throw new Error("added stream run has not completed");
      }
    },
    { timeout: 5000 },
  );
};
