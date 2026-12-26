import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { HistoryStore } from "@codescan/history";
import { expect, vi } from "vitest";

import { createMutableArray, type MutableArray } from "../../../state/mutable-collections.js";
import { CLOCK } from "../../../test-utils/scan/test-values.fixture.js";
import {
  builder,
  createRepo,
  deferred,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
} from "../../../test-utils/ui/ui-run-manager.fixture.js";
import {
  createUiRunManager,
  type UiRunManager,
} from "../../../test-utils/ui/ui-run-manager-runtime.fixture.js";
import type { UiRunManagerOptions } from "../run-operations.js";
import {
  abortingDetector,
  type DeferredSignal,
  neverDrainingDetector,
  skippedRetryDetectors,
  type SkippedRetryState,
  type SkippedRetryTracking,
  tailRetryDetectors,
  type TailRetryState,
} from "./shutdown-detectors.fixture.js";
import { advancingClock } from "./shutdown-run-steps.fixture.js";

const CHECKED_FILE = "checked.ts";

export interface PreflightFailureScenario {
  readonly repo: string;
  readonly store: HistoryStore;
  readonly id: string;
  readonly manager: UiRunManager;
  readonly initial: UiRunManager;
  readonly probing: DeferredSignal;
  readonly release: DeferredSignal;
}

export interface FinishSkippedScenario {
  readonly store: HistoryStore;
  readonly manager: UiRunManager;
  readonly id: string;
  readonly state: SkippedRetryState;
  readonly retried: MutableArray<string>;
  readonly cleaning: DeferredSignal;
  readonly release: DeferredSignal;
}

export interface AbortingScanScenario {
  readonly manager: UiRunManager;
  readonly store: HistoryStore;
  readonly id: string;
}

export interface NeverDrainingScenario {
  readonly manager: UiRunManager;
}

export interface TailRetryScenario {
  readonly manager: UiRunManager;
  readonly store: HistoryStore;
  readonly id: string;
  readonly state: TailRetryState;
  readonly calls: MutableArray<string>;
}

const failingResumeManager = (
  options: UiRunManagerOptions,
  probing: DeferredSignal,
  release: DeferredSignal,
): UiRunManager =>
  createUiRunManager({
    ...options,
    preflightDeps: {
      ...preflightDeps,
      exec: async () => {
        probing.resolve();
        await release.promise;
        return {
          ok: false,
          reason: "failed",
          detail: "synthetic preflight failure",
        };
      },
    },
  });

export const startPreflightFailureScenario = async (): Promise<PreflightFailureScenario> => {
  const { historyPath, repo, store } = await createRepo();
  const options: UiRunManagerOptions = {
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(),
  };
  const initial = createUiRunManager(options);
  const { id } = await initial.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => {
    expect(store.getScan(id)?.status).toBe("completed");
  });
  const probing = deferred();
  const release = deferred();
  const manager = failingResumeManager(options, probing, release);
  return { repo, store, id, manager, initial, probing, release };
};

export const startFinishSkippedScenario = async (): Promise<FinishSkippedScenario> => {
  const { historyPath, repo, store } = await createRepo();
  const cleaning = deferred();
  const release = deferred();
  const state: SkippedRetryState = { retry: false };
  const retried = createMutableArray<string>();
  const tracking: SkippedRetryTracking = { state, retried, cleaning, release };
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    retryAttempts: 0,
    buildDetectors: skippedRetryDetectors(tracking),
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["oss", "agw"] });
  await vi.waitFor(() => {
    expect(store.getScan(id)?.status).toBe("completed");
  });
  return { store, manager, id, state, retried, cleaning, release };
};

export const startAbortingScanScenario = async (): Promise<AbortingScanScenario> => {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const started = deferred();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(undefined, abortingDetector(started)),
    ...manifest,
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  return { manager, store, id };
};

export const startNeverDrainingScenario = async (): Promise<NeverDrainingScenario> => {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const started = deferred();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    now: advancingClock(CLOCK.started, CLOCK.finished),
    preflightDeps,
    buildDetectors: builder(undefined, neverDrainingDetector(started)),
    ...manifest,
  });
  await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  return { manager };
};

const prepareTailRetryRepo = async (): Promise<{
  readonly root: string;
  readonly historyPath: string;
  readonly repo: string;
  readonly store: HistoryStore;
}> => {
  const { root, historyPath, repo, store } = await createRepo(["source.ts", "b.ts", CHECKED_FILE]);
  await writeFile(join(repo, "b.ts"), "export const b = 2;\n");
  await writeFile(join(repo, CHECKED_FILE), "export const checked = true;\n");
  execFileSync(GIT_COMMAND, ["add", "b.ts", CHECKED_FILE], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "second file"], { cwd: repo });
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { enabled: false, dir: join(root, "cache") } }),
  );
  return { root, historyPath, repo, store };
};

export const startTailRetryScenario = async (added: boolean): Promise<TailRetryScenario> => {
  const { historyPath, repo, store } = await prepareTailRetryRepo();
  const state: TailRetryState = { round: 0 };
  const calls = createMutableArray<string>();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    retryAttempts: 0,
    buildDetectors: tailRetryDetectors(calls, state),
  });
  const { id } = await manager.start({
    targetDir: repo,
    streams: added ? ["oss"] : ["oss", "agw"],
  });
  await vi.waitFor(() => {
    expect(store.lockState(id)).toBeUndefined();
  });
  return { manager, store, id, state, calls };
};
