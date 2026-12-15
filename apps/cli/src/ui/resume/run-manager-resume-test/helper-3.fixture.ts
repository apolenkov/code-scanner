import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, vi } from "vitest";

import {
  builder,
  createRepo,
  deferred,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray, type MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";
import type {
  SplitStep0011Context,
  SplitStep0015Context,
  SplitStep0032Context,
  SplitStep0033Context,
  SplitStep0034Context,
  SplitStep0035Context,
  SplitStep0036Context,
  SplitStep0037Context,
  SplitStep0038Context,
} from "./helper-1.fixture.js";
import { caseStep0003 } from "./helper-1.fixture.js";
import type { SplitStep0022Context } from "./helper-2.fixture.js";
import {
  caseStep0002,
  splitObject0001,
  splitStep0001,
  splitStep0005,
  splitStep0007,
  splitStep0008,
  splitStep0009,
  splitStep0010,
  splitStep0012,
  splitStep0018,
  splitStep0024,
} from "./helper-2.fixture.js";

function caseSetup0001(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly historyPath: string;
    readonly scanned: { readonly paths: MutableArray<string> };
    readonly manifest: {
      entries: import("../../lifecycle/mutable-collections.js").MutableMap<
        string,
        readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[]
      >;
      readTrackedManifest: (
        scanId: string,
      ) => readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[] | undefined;
      recordTrackedManifest: (
        scanId: string,
        tracked: readonly import("../../lifecycle/manifest.js").TrackedManifestEntry[],
      ) => void;
      recordTrackedHashes: import("vitest").Mock<
        (
          _scanId: string,
          _hashes: readonly import("../../lifecycle/manifest.js").TrackedManifestHash[],
        ) => undefined
      >;
    };
  }>,
): import("../run-manager.js").UiRunManager {
  return splitStep0005(context);
}

async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { manager, id, store, repo, ossPaths, detectorPathSets, selectedOssTools, agwPaths } =
    splitContext;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  await writeFile(join(repo, "added.ts"), "const newFile = true;\n");
  execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
  await manager.addStream(id, {
    detectorId: "oss",
    ossTools: ["gitleaks"],
    acknowledgeDrift: true,
  });
  await vi.waitFor(() => expect(store.scanRuns(id)[1]?.status).toBe("completed"), {
    timeout: 5000,
  });
  expect(store.getScan(id)?.status).toBe("stopped-manual");
  await splitStep0007({
    ossPaths,
    detectorPathSets,
    selectedOssTools,
    manager,
    repo,
    id,
    store,
    agwPaths,
  });
}

async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const {
    store,
    historyPath,
    manifest,
    detectorPathSets,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  } = splitContext;
  const selectedOssTools = createMutableArray<readonly string[] | undefined>();
  await splitStep0033({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

async function splitStep0016(
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
  repo: string,
): Promise<void> {
  const manifest = manifestHarness();
  const started = deferred();
  const blocked = { once: false };
  const agwPaths = createMutableArray<string>();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifest,
    buildDetectors: builder(undefined, async ({ item, signal }) => {
      return splitStep0012({ agwPaths, item, blocked, started, signal });
    }),
  });
  await splitStep0008({ manager, repo, started, store, agwPaths, historyPath });
}

export async function splitStep0017(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const scanned: { readonly paths: MutableArray<string> } = {
    paths: createMutableArray<string>(),
  };
  const manager = caseSetup0001({ store, historyPath, scanned, manifest });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await caseStep0002({ store, id, repo, manager, scanned });
  caseStep0003(scanned);
}

async function splitStep0019(
  repo: string,
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
): Promise<void> {
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "fixture2"], {
    cwd: repo,
  });
  const started = deferred();
  const blocked = { once: false };
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifestHarness(),
    buildDetectors: builder(undefined, async ({ item, signal }) => {
      return splitStep0018({ item, blocked, started, signal });
    }),
  });
  await splitStep0009({ manager, repo, started, store, historyPath });
}

export async function splitStep0020(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  const manifest = manifestHarness();
  const started = deferred();
  const agwCalls = { value: 0 };
  const agwPaths = createMutableArray<string>();
  const ossPaths = createMutableArray<string>();
  const detectorPathSets = createMutableArray<string[]>();
  await splitStep0015({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

export async function splitStep0021(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  await writeFile(join(repo, "zz-last.ts"), "const last = true;\n");
  execFileSync(GIT_COMMAND, ["add", "zz-last.ts"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "fixture2"], {
    cwd: repo,
  });
  await splitStep0016(store, historyPath, repo);
}

async function splitStep0022(splitContext: SplitStep0022Context): Promise<void> {
  const { manager, repo, started, store, piSuffix } = splitContext;
  const { id } = await manager.start({
    targetDir: repo,
    streams: ["pi", "agw"],
  });
  await splitStep0010({ started, manager, id, store, piSuffix, repo });
}

export async function splitStep0023(): Promise<void> {
  const { historyPath, repo, store } = await createRepo();
  await writeFile(join(repo, "zz-last.ts"), "const last = true;\n");
  execFileSync(GIT_COMMAND, ["add", "zz-last.ts"], { cwd: repo });
  await splitStep0019(repo, store, historyPath);
}

function splitStep0025(): void {
  splitStep0024();
}

function splitStep0026(): void {
  splitStep0025();
}

function splitStep0027(): void {
  splitStep0026();
}

export function splitStep0028(): void {
  splitStep0027();
}

export async function splitStep0029(): Promise<void> {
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
    buildDetectors: (input) => ({
      ...splitObject0001(input, piSuffix, started),
    }),
  });
  await splitStep0022({ manager, repo, started, store, piSuffix });
}

async function splitStep0032(splitContext: SplitStep0032Context): Promise<void> {
  const { manager, repo, started, store, ossPaths, detectorPathSets, selectedOssTools, agwPaths } =
    splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  await splitStep0011({
    manager,
    id,
    store,
    repo,
    ossPaths,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
  });
}

async function splitStep0033(splitContext: SplitStep0033Context): Promise<void> {
  const {
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  } = splitContext;
  await splitStep0034({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

async function splitStep0034(splitContext: SplitStep0034Context): Promise<void> {
  const {
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  } = splitContext;
  await splitStep0035({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

async function splitStep0035(splitContext: SplitStep0035Context): Promise<void> {
  const {
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  } = splitContext;
  await splitStep0036({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

async function splitStep0036(splitContext: SplitStep0036Context): Promise<void> {
  const {
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  } = splitContext;
  await splitStep0037({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

async function splitStep0037(splitContext: SplitStep0037Context): Promise<void> {
  const {
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  } = splitContext;
  await splitStep0038({
    store,
    historyPath,
    manifest,
    detectorPathSets,
    selectedOssTools,
    agwPaths,
    agwCalls,
    started,
    ossPaths,
    repo,
  });
}

async function splitStep0038(splitContext: SplitStep0038Context): Promise<void> {
  const manager = createUiRunManager({
    store: splitContext.store,
    historyPath: splitContext.historyPath,
    env: env(),
    preflightDeps,
    ...splitContext.manifest,
    buildDetectors: (input) => {
      splitContext.detectorPathSets.push([...input.trackedPaths].sort());
      if (input.streams.includes("oss")) {
        splitContext.selectedOssTools.push(input.ossTools);
      }
      return splitStep0001({
        input,
        agwPaths: splitContext.agwPaths,
        agwCalls: splitContext.agwCalls,
        started: splitContext.started,
        ossPaths: splitContext.ossPaths,
      });
    },
  });
  await splitStep0032({ ...splitContext, manager });
}
