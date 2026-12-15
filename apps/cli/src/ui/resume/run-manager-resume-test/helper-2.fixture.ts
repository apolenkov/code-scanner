import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openHistory } from "@codescan/history";
import { expect, vi } from "vitest";

import { setField, updateField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import {
  builder,
  env,
  GIT_COMMAND,
  preflightDeps,
  resources,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";
import type {
  SplitStep0001Context,
  SplitStep0002Context,
  SplitStep0003Context,
  SplitStep0004Context,
  SplitStep0006Context,
  SplitStep0007Context,
  SplitStep0008Context,
  SplitStep0009Context,
  SplitStep0010Context,
  SplitStep0012Context,
  SplitStep0018Context,
  SplitStep0030Context,
  SplitType0001,
  SplitType0002,
} from "./helper-1.fixture.js";
import { splitStep0013, splitStep0014 } from "./helper-1.fixture.js";

export async function caseStep0002(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly id: string;
    readonly repo: string;
    readonly manager: import("../run-manager.js").UiRunManager;
    readonly scanned: { readonly paths: MutableArray<string> };
  }>,
): Promise<void> {
  const { store, id, repo, manager, scanned } = context;
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });
  await writeFile(join(repo, "source.ts"), "const changed = true;\n");
  await writeFile(join(repo, "added.ts"), "const newFile = true;\n");
  execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
  await splitStep0006({ manager, id, store, scanned });
}

export function splitStep0001(splitContext: SplitStep0001Context): {
  detectors: {
    id: string;
    version: string;
    scan: ({
      signal,
      item,
    }: import("@codescan/core").DetectorInput) => Promise<
      | { status: "error"; code: string; findings?: never }
      | { status: "ok"; findings: never[]; code?: never }
    >;
  }[];
  close: () => Promise<void>;
} {
  const { input, agwPaths, agwCalls, started, ossPaths } = splitContext;
  return splitStep0030({ input, agwPaths, agwCalls, started, ossPaths });
}

async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { deadToken, dead, id, store, agwPaths, manager, repo } = splitContext;
  if (deadToken === undefined) throw new Error("expected the run lease");
  dead.resumeScan(id, { owner: deadToken });
  expect(store.getScan(id)?.status).toBe("running");
  agwPaths.clear();
  await manager.start({
    targetDir: repo,
    streams: ["agw"],
    resumeFrom: id,
  });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });
  expect(agwPaths).toEqual(["zz-last.ts"]);
  const runs = store.scanRuns(id);
  expect(runs.map((run) => run.status)).toEqual(["stopped-manual", "failed", "completed"]);
  expect(runs[1]?.detail).toEqual({ interrupted: "owner-lease-stale" });
  expect(store.files(id)).toHaveLength(2);
  expect(store.lockState(id)).toBeUndefined();
}

async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { historyPath, id, store, manager, repo } = splitContext;
  const raw = new DatabaseSync(historyPath);
  raw
    .prepare(
      "UPDATE scans SET config_hash = 'old-hash', request_json = json_set(request_json, '$.piMode', 'full', '$.piTriageThreshold', 0.5) WHERE id = ?",
    )
    .run(id);
  raw.close();
  expect(store.getScan(id)?.configHash).toBe("old-hash");
  await manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });
  const newHash = store.getScan(id)?.configHash ?? "";
  expect(newHash).not.toBe("old-hash");
  expect(store.completedKeysForStream(id, "agw", { inputFp: newHash }).size).toBe(2);
  const runs = store.scanRuns(id);
  expect(runs).toHaveLength(2);
  expect(runs.at(-1)?.inputFp).toBe(newHash);
}

async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { manager, repo, id, store, before } = splitContext;
  await expect(
    manager.start({
      targetDir: repo,
      streams: ["pi", "agw"],
      resumeFrom: id,
    }),
  ).rejects.toThrow(/--no-pi-batch/);
  await expect(manager.addStream(id, { detectorId: "oss" })).rejects.toThrow(/--no-pi-batch/);
  await expect(manager.addStream(id, { detectorId: "oss" })).rejects.toMatchObject({
    code: "resume-mismatch",
  });
  const after = store.getScan(id);
  expect(after?.configHash).toBe(before?.configHash);
  expect(after?.request).toEqual(before?.request);
  expect(after?.status).toBe("stopped-manual");
}

export function splitStep0005(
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
  return splitStep0031(context);
}

async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { manager, id, store, scanned } = splitContext;
  await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toMatchObject({
    code: "head-drift",
  });
  expect(store.scanRuns(id)).toHaveLength(1);
  await manager.addStream(id, {
    detectorId: "pi",
    acknowledgeDrift: true,
  });
  await vi.waitFor(() => expect(store.scanRuns(id)).toHaveLength(2), {
    timeout: 5000,
  });
  await vi.waitFor(() => expect(store.scanRuns(id)[1]?.status).toBe("completed"), {
    timeout: 5000,
  });
  expect(store.getScan(id)?.status).toBe("completed");
  expect(scanned.paths).toContain("source.ts");
}

export async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { ossPaths, detectorPathSets, selectedOssTools, manager, repo, id, store, agwPaths } =
    splitContext;
  expect(ossPaths).toEqual(["source.ts"]);
  expect(detectorPathSets).toEqual([["source.ts"], ["source.ts"], ["source.ts"]]);
  expect(selectedOssTools).toEqual([["gitleaks"]]);
  await expect(
    manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id }),
  ).rejects.toMatchObject({ code: "head-drift" });
  await manager.start({
    targetDir: repo,
    streams: ["agw"],
    resumeFrom: id,
    acknowledgeDrift: true,
  });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  expect(agwPaths).toEqual(["source.ts", "source.ts"]);
}

export async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { manager, repo, started, store, agwPaths, historyPath } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  await vi.waitFor(() => expect(store.completedKeys(id).size).toBe(1), {
    timeout: 5000,
  });
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  expect(store.completedKeys(id).size).toBe(1);
  expect([...agwPaths].sort()).toEqual(["source.ts", "zz-last.ts"]);
  const dead = openHistory(historyPath, { now: () => 1000 });
  resources.stores.push(dead);
  const deadToken = dead.acquireRun(id, "dead-owner", 45_000);
  await splitStep0002({ deadToken, dead, id, store, agwPaths, manager, repo });
}

export async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { manager, repo, started, store, historyPath } = splitContext;
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  await vi.waitFor(() => expect(store.completedKeys(id).size).toBe(1), {
    timeout: 5000,
  });
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  await splitStep0003({ historyPath, id, store, manager, repo });
}

export async function splitStep0010(splitContext: SplitStep0010Context): Promise<void> {
  const { started, manager, id, store, piSuffix, repo } = splitContext;
  await started.promise;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  const before = store.getScan(id);
  expect(before?.request?.detectors).toContain("pi@test-v1");
  setField(piSuffix, "value", "+batch");
  await expect(
    manager.start({
      targetDir: repo,
      streams: ["pi", "agw"],
      resumeFrom: id,
    }),
  ).rejects.toMatchObject({ code: "resume-mismatch" });
  await splitStep0004({ manager, repo, id, store, before });
}

export async function splitStep0012(
  splitContext: SplitStep0012Context,
): Promise<
  | { status: "error"; code: string; findings?: never }
  | { status: "ok"; findings: never[]; code?: never }
> {
  const { agwPaths, item, blocked, started, signal } = splitContext;
  agwPaths.push(item.path);
  if (item.path === "zz-last.ts" && !blocked.once) {
    setField(blocked, "once", true);
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    return { status: "error", code: "test-aborted" };
  }
  return { status: "ok", findings: [] };
}

export async function splitStep0018(
  splitContext: SplitStep0018Context,
): Promise<
  | { status: "error"; code: string; findings?: never }
  | { status: "ok"; findings: never[]; code?: never }
> {
  const { item, blocked, started, signal } = splitContext;
  if (item.path === "zz-last.ts" && !blocked.once) {
    setField(blocked, "once", true);
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    return { status: "error", code: "test-aborted" };
  }
  return { status: "ok", findings: [] };
}

export interface SplitStep0022Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly store: import("@codescan/history").HistoryStore;
  readonly piSuffix: { value: string };
}

export function splitStep0024(): void {
  splitStep0014();
}

type SplitObject0001Type = Pick<
  import("../../../stream-activity/wire-detectors.js").BuiltDetectors,
  "detectors" | "close"
>;

export function splitObject0001(
  input: import("../../../stream-activity/wire-detectors.js").DetectorsInput,
  piSuffix: { value: string },
  started: { readonly promise: Promise<void>; readonly resolve: () => void },
): SplitObject0001Type {
  return {
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1${id === "pi" ? piSuffix.value : ""}`,
      scan: async ({ signal }) => {
        return splitStep0013(started, signal);
      },
    })),
    close: () => Promise.resolve(),
  };
}

function splitStep0030(splitContext: SplitStep0030Context): SplitType0001 {
  const { input, agwPaths, agwCalls, started, ossPaths } = splitContext;
  return {
    detectors: input.streams.map((id) => ({
      id: id,
      version: `${id}@test-v1`,
      scan: async ({ signal, item }) => {
        if (id === "agw") agwPaths.push(item.path);
        if (id === "agw" && agwCalls.value === 0) {
          updateField(agwCalls, "value", (currentValue) => currentValue + 1);
          started.resolve();
          await new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), {
              once: true,
            });
          });
          return { status: "error", code: "test-aborted" };
        }
        if (id === "oss") ossPaths.push(item.path);
        return { status: "ok", findings: [] };
      },
    })),
    close: () => Promise.resolve(),
  };
}

function splitStep0031(context: SplitType0002): import("../run-manager.js").UiRunManager {
  const { store, historyPath, scanned, manifest } = context;
  return createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder((_, path) => scanned.paths.push(path)),
    ...manifest,
  });
}
