import { expect, vi } from "vitest";

import { updateCell } from "../../../scan-command/state-cell.js";
import { setField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import { builder, env, preflightDeps } from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { UiProgressEvent } from "../../cache-warning/dto.js";
import { createMutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";
import type {
  SplitStep0001Context,
  SplitStep0002Context,
  SplitStep0003Context,
  SplitStep0006Context,
  SplitStep0007Context,
  SplitStep0008Context,
  SplitStep0011Context,
  SplitType0001,
  SplitType0002,
} from "./helper-1.fixture.js";
import { splitStep0010 } from "./helper-1.fixture.js";

async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { probing, manager, id, release, rejected, store, initial } = splitContext;
  await probing.promise;
  const events = createMutableArray<UiProgressEvent>();
  const unsubscribe = manager.subscribe(id, (event) => events.push(event));
  release.resolve();
  await rejected;
  unsubscribe();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    type: "done",
    data: { status: "failed" },
  });
  expect(store.lockState(id)).toBeUndefined();
  await manager.shutdown();
  await initial.shutdown();
}

async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { store, id, state, manager, cleaning, release, retried } = splitContext;
  store.setStreamSkipped(id, ["oss", "agw"]);
  setField(state, "retry", true);
  await manager.finishSkipped(id);
  await cleaning.promise;
  const shutdown = manager.shutdown();
  release.resolve();
  await shutdown;
  expect(retried).toEqual(["agw"]);
  expect(
    store
      .scanRuns(id)
      .filter((run) => run.kind === "stream")
      .map((run) => run.streamKey),
  ).toEqual(["agw"]);
  expect(store.getScan(id)?.streamState?.skipped).toEqual(["oss"]);
  expect(store.lockState(id)).toBeUndefined();
}

async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { added, manager, id, store, state, calls } = splitContext;
  if (added) {
    await manager.addStream(id, { detectorId: "agw" });
    await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  }
  setField(state, "round", 1);
  calls.clear();
  await manager.retryStream(id, { detectorId: "agw" });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  expect(calls.toSorted()).toEqual(["b.ts", "source.ts"]);
  setField(state, "round", 2);
  calls.clear();
  await manager.retryStream(id, { detectorId: "agw" });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  expect(calls).toEqual(["b.ts"]);
  expect(store.files(id).every((file) => file.streams.get("agw") === "checked")).toBe(true);
  await manager.shutdown();
}

export function splitStep0004(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly historyPath: string;
    readonly scan: (
      input: import("@codescan/core").DetectorInput,
    ) => Promise<import("@codescan/core").DetectorResult>;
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
  return splitStep0034(context);
}

export function splitStep0005(
  context: Readonly<{
    readonly store: import("@codescan/history").HistoryStore;
    readonly historyPath: string;
    readonly scan: (
      input: import("@codescan/core").DetectorInput,
    ) => Promise<import("@codescan/core").DetectorResult>;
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
  return splitStep0035(context);
}

export async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { manager, repo, id, probing, release, store, initial } = splitContext;
  const resume = manager.start({
    targetDir: repo,
    streams: ["agw"],
    resumeFrom: id,
  });
  const rejected = expect(resume).rejects.toMatchObject({
    code: "preflight-failed",
  });
  await splitStep0001({ probing, manager, id, release, rejected, store, initial });
}

export async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { manager, repo, store, state, cleaning, release, retried } = splitContext;
  const { id } = await manager.start({
    targetDir: repo,
    streams: ["oss", "agw"],
  });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"));
  await splitStep0002({ store, id, state, manager, cleaning, release, retried });
}

function splitStep0008(
  splitContext: SplitStep0008Context,
): Promise<
  | { status: "error"; code: string; findings?: never }
  | { status: "ok"; findings: never[]; code?: never }
> {
  const { id, calls, item, state } = splitContext;
  if (id === "agw") calls.push(item.path);
  const failed =
    id === "agw" &&
    item.path !== "checked.ts" &&
    (state.round === 0 || (state.round === 1 && item.path === "b.ts"));
  return Promise.resolve(
    failed ? { status: "error", code: "synthetic-failure" } : { status: "ok", findings: [] },
  );
}

export async function splitStep0011(splitContext: SplitStep0011Context): Promise<void> {
  const { manager, repo, added, store, state, calls } = splitContext;
  const { id } = await manager.start({
    targetDir: repo,
    streams: added ? ["oss"] : ["oss", "agw"],
  });
  await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
  await splitStep0003({ added, manager, id, store, state, calls });
}

export interface SplitStep0024Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0025Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0026Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

type SplitObject0001Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "historyPath" | "env" | "preflightDeps" | "retryAttempts" | "buildDetectors"
>;

export function splitObject0001(
  historyPath: string,
  calls: import("../../lifecycle/mutable-array.js").MutableArray<string>,
  state: { round: number },
): SplitObject0001Type {
  return {
    historyPath,
    env: env(),
    preflightDeps,
    retryAttempts: 0,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: ({ item }) => {
          return splitStep0008({ id, calls, item, state });
        },
      })),
      close: () => Promise.resolve(),
    }),
  };
}

type SplitObject0002Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "buildDetectors"
>;

interface SplitObject0002Context {
  readonly state: { retry: boolean };
  readonly retried: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly cleaning: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly release: { readonly promise: Promise<void>; readonly resolve: () => void };
}

export function splitObject0002(splitContext: SplitObject0002Context): SplitObject0002Type {
  const { state, retried, cleaning, release } = splitContext;
  return {
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: () => {
          return splitStep0010(state, retried, id);
        },
      })),
      close: async () => {
        if (state.retry && input.streams.length === 1 && input.streams[0] === "agw") {
          cleaning.resolve();
          await release.promise;
        }
      },
    }),
  };
}

type SplitObject0003Type = Pick<
  {
    store: import("@codescan/history").HistoryStore;
    historyPath: string;
    env: NodeJS.ProcessEnv;
    preflightDeps: {
      exec: () => Promise<{ readonly ok: true }>;
      probeUrl: () => Promise<{ readonly ok: boolean }>;
      exists: () => Promise<boolean>;
    };
    buildDetectors: (
      input: import("../../../stream-activity/wire-detectors.js").DetectorsInput,
    ) => import("../../../stream-activity/wire-detectors.js").BuiltDetectors;
  },
  "store" | "historyPath" | "env" | "preflightDeps" | "buildDetectors"
>;

export function splitObject0003(
  store: import("@codescan/history").HistoryStore,
  historyPath: string,
): SplitObject0003Type {
  return { store, historyPath, env: env(), preflightDeps, buildDetectors: builder() };
}

interface SplitStep0027Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly now: import("../../../scan-command/state-cell.js").StateCell<number>;
  readonly scan: (
    input: import("@codescan/core").DetectorInput,
  ) => Promise<import("@codescan/core").DetectorResult>;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly repo: string;
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
}

export async function splitStep0027(splitContext: SplitStep0027Context): Promise<void> {
  const { store, historyPath, now, scan, manifest, repo, started } = splitContext;
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    now: () => {
      const tick = now.get();
      updateCell(now, (currentValue) => currentValue + 2000);
      return tick;
    },
    preflightDeps,
    buildDetectors: builder(undefined, scan),
    ...manifest,
  });
  await manager.start({ targetDir: repo, streams: ["agw"] });
  await started.promise;
  await expect(manager.shutdown()).rejects.toThrow(/still running/);
}

export interface SplitStep0028Context {
  readonly repo: string;
  readonly root: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly added: boolean;
}

function splitStep0034(context: SplitType0001): import("../run-manager.js").UiRunManager {
  const { store, historyPath, scan, manifest } = context;
  return createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(undefined, scan),
    ...manifest,
  });
}

function splitStep0035(context: SplitType0002): import("../run-manager.js").UiRunManager {
  const { store, historyPath, scan, manifest } = context;
  return createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(undefined, scan),
    ...manifest,
  });
}
