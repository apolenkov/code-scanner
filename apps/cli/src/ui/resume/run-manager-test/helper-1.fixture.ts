import { openHistory } from "@codescan/history";
import { expect, vi } from "vitest";

import {
  builder,
  createRepo,
  env,
  manifestHarness,
  preflightDeps,
  resources,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { UiProgressEvent } from "../../cache-warning/dto.js";
import { createUiRunManager } from "../run-manager.js";
import type { TrackedManifestEntry } from "../run-operations.js";

export const openLegacyJudgedScan = (
  store: ReturnType<typeof openHistory>,
  targetDir: string,
  id: string,
): void => {
  store.openScan({
    id,
    targetDir,
    streams: ["agw"],
    configHash: "legacy-config",
    reveal: false,
    total: 0,
    startedAt: 1000,
    request: {
      v: 1,
      streams: ["agw"],
      judge: "jev",
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "domains",
        roster: "roster",
        customSpecs: "specs",
      },
      detectors: ["jev@jev-latest+adapter-contract-1", "agw@1.0.0"],
    },
  });
  store.finishScan(id, "completed", { counts: { files: 0 } }, 2000);
};

export interface OpenedScanFixture {
  readonly id: string;
  readonly targetDir: string;
  readonly streams: readonly ["agw"];
  readonly configHash: string;
  readonly reveal: boolean;
  readonly total: number;
  readonly startedAt: number;
}

export const openedScan = (id: string): OpenedScanFixture => ({
  id,
  targetDir: "/repo",
  streams: ["agw"],
  configHash: "config-fp",
  reveal: false,
  total: 10,
  startedAt: 1000,
});

export interface SplitStep0001Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly runId: number;
  readonly unsubscribe: () => void;
  readonly events: import("../../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>;
}

export interface SplitStep0002Context {
  readonly timings: object & Record<"totalWallMs", unknown>;
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly pathsAtDispatch: import("../../lifecycle/mutable-array.js").MutableArray<
    readonly TrackedManifestEntry[] | undefined
  >;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly root: string;
}

export interface SplitStep0003Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0004Context {
  readonly summary: unknown;
  readonly store: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly pathsAtDispatch: import("../../lifecycle/mutable-array.js").MutableArray<
    readonly TrackedManifestEntry[] | undefined
  >;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly root: string;
}

export function splitStep0005(
  receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>,
  item: import("@codescan/core").FileItem,
): Promise<{ status: "ok"; findings: never[] }> {
  receivedText.push(item.text);
  return Promise.resolve({ status: "ok", findings: [] });
}

export interface SplitStep0006Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly pathsAtDispatch: import("../../lifecycle/mutable-array.js").MutableArray<
    readonly TrackedManifestEntry[] | undefined
  >;
  readonly root: string;
}

export interface SplitStep0007Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export function splitStep0008(
  store: import("@codescan/history").HistoryStore,
  owner: string,
  runId: number,
): void {
  store.updateProgress("scan-remote", 5, 10, owner);
  const manager = createUiRunManager({ store });
  expect(manager.progress("scan-remote")).toMatchObject({
    done: 5,
    total: 10,
    phase: { name: "scan" },
  });
  expect(manager.progress("other-scan")).toBeUndefined();
  store.finishScanRun(runId, {
    owner,
    status: "completed",
    markStream: "pi",
  });
  store.releaseRun(owner);
  store.close();
  resources.stores.splice(resources.stores.indexOf(store), 1);
}

export interface SplitStep0009Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0011Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export async function splitStep0012(): Promise<void> {
  const { historyPath, repo, store } = await createRepo([]);
  const manifest = manifestHarness();
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(),
    ...manifest,
  });
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), {
    timeout: 5000,
  });
  expect(manifest.entries.get(id)).toEqual([]);
  expect(manifest.readTrackedManifest(id)).toEqual([]);
}

export interface SplitStep0013Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0015Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0017Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0019Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0021Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0023Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0025Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0026Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly selected: import("../../lifecycle/mutable-array.js").MutableArray<
    readonly string[] | undefined
  >;
}

export interface SplitStep0027Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0029Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0030Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0031Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0032Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export interface SplitStep0033Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly receivedText: import("../../lifecycle/mutable-array.js").MutableArray<string>;
  readonly outside: string;
  readonly externalContent: "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
}

export type SplitObject0001Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "store" | "historyPath" | "env" | "preflightDeps" | "buildDetectors"
>;

export type SplitObject0002Type = Pick<
  import("../run-operations.js").UiRunManagerOptions,
  "store" | "historyPath" | "env" | "preflightDeps" | "buildDetectors"
>;

export type SplitObject0003Type = Pick<
  {
    headThen: string | undefined;
    headNow: string | undefined;
    filesAdded: number;
    filesRemoved: number;
    filesModified: number;
  },
  "headThen" | "headNow" | "filesAdded" | "filesRemoved" | "filesModified"
>;

export async function splitStep0036(
  manager: import("../run-manager.js").UiRunManager,
  repo: string,
  store: import("@codescan/history").HistoryStore,
): Promise<void> {
  const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
  await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });
  const outcomes = await Promise.allSettled([
    manager.addStream(id, { detectorId: "pi" }),
    manager.addStream(id, { detectorId: "pi" }),
  ]);
  await vi.waitFor(() => expect(store.scanRuns(id)[1]?.status).toBe("completed"), {
    timeout: 5000,
  });
  expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
  const rejected = outcomes.filter((o) => o.status === "rejected");
  expect(rejected).toHaveLength(1);
  expect(rejected[0]?.reason).toMatchObject({ code: "scan-already-running" });
  expect(store.scanRuns(id)).toHaveLength(2);
}
