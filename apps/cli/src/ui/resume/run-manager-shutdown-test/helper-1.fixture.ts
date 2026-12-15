import { expect, vi } from "vitest";

export function caseSetup0009(started: {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}): (
  input: import("@codescan/core").DetectorInput,
) => Promise<import("@codescan/core").DetectorResult> {
  return async ({ signal }) => {
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    return { status: "error", code: "test-aborted" };
  };
}

export async function caseStep0011(
  context: Readonly<{
    readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
    readonly manager: import("../run-manager.js").UiRunManager;
    readonly store: import("@codescan/history").HistoryStore;
    readonly id: string;
  }>,
): Promise<void> {
  const { started, manager, store, id } = context;
  await started.promise;
  await manager.shutdown();
  expect(store.getScan(id)?.status).toBe("stopped-manual");
  expect(store.lockState(id)).toBeUndefined();
}

export function caseSetup0001(started: {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}): (
  input: import("@codescan/core").DetectorInput,
) => Promise<import("@codescan/core").DetectorResult> {
  return async ({ signal }) => {
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
    return { status: "error", code: "test-aborted" };
  };
}

export async function caseStep0003(
  context: Readonly<{
    readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
    readonly manager: import("../run-manager.js").UiRunManager;
    readonly id: string;
    readonly store: import("@codescan/history").HistoryStore;
  }>,
): Promise<void> {
  const { started, manager, id, store } = context;
  await started.promise;
  await manager.stop(id);
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("stopped-manual"), {
    timeout: 5000,
  });
  expect(store.lockState(id)).toBeUndefined();
  expect(store.files(id)).toHaveLength(1);
}

export interface SplitStep0001Context {
  readonly probing: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly id: string;
  readonly release: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly rejected: Promise<void>;
  readonly store: import("@codescan/history").HistoryStore;
  readonly initial: import("../run-manager.js").UiRunManager;
}

export interface SplitStep0002Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly state: { retry: boolean };
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly cleaning: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly release: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly retried: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0003Context {
  readonly added: boolean;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0006Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly id: string;
  readonly probing: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly release: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly store: import("@codescan/history").HistoryStore;
  readonly initial: import("../run-manager.js").UiRunManager;
}

export interface SplitStep0007Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { retry: boolean };
  readonly cleaning: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly release: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly retried: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0008Context {
  readonly id: string;
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly item: import("@codescan/core").FileItem;
  readonly state: { round: number };
}

export interface SplitStep0009Context {
  readonly options: {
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
  };
  readonly probing: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly release: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly repo: string;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly initial: import("../run-manager.js").UiRunManager;
}

export function splitStep0010(
  state: { retry: boolean },
  retried: import("../../lifecycle/mutable-array.js").MutableArray<string>,
  id: string,
): Promise<
  | { status: "ok"; findings: never[]; code?: never }
  | { status: "error"; code: string; findings?: never }
> {
  if (state.retry) retried.push(id);
  return Promise.resolve(
    state.retry ? { status: "ok", findings: [] } : { status: "error", code: "synthetic-failure" },
  );
}

export interface SplitStep0011Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0012Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0013Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0014Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0015Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0016Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0017Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0018Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0019Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0020Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0021Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0022Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export interface SplitStep0023Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly added: boolean;
  readonly store: import("@codescan/history").HistoryStore;
  readonly state: { round: number };
  readonly calls: import("../../lifecycle/mutable-array.js").MutableArray<string>;
}

export type SplitType0001 = Readonly<{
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
}>;

export type SplitType0002 = Readonly<{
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
}>;
