import { openHistory } from "@codescan/history";
import { expect, it, vi } from "vitest";

import {
  builder,
  createRepo,
  env,
  preflightDeps,
  resources,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../run-manager.js";

export function caseStep0003(scanned: { readonly paths: MutableArray<string> }): void {
  expect(scanned.paths).not.toContain("added.ts");
}

export interface SplitStep0001Context {
  readonly input: import("../../../stream-activity/wire-detectors.js").DetectorsInput;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
}

export interface SplitStep0002Context {
  readonly deadToken: string | undefined;
  readonly dead: import("@codescan/history").HistoryStore;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly agwPaths: MutableArray<string>;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
}

export interface SplitStep0003Context {
  readonly historyPath: string;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
}

export interface SplitStep0004Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly before: import("@codescan/history").ScanRecord | undefined;
}

export interface SplitStep0006Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly scanned: { readonly paths: MutableArray<string> };
}

export interface SplitStep0007Context {
  readonly ossPaths: MutableArray<string>;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly agwPaths: MutableArray<string>;
}

export interface SplitStep0008Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly store: import("@codescan/history").HistoryStore;
  readonly agwPaths: MutableArray<string>;
  readonly historyPath: string;
}

export interface SplitStep0009Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
}

export interface SplitStep0010Context {
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly piSuffix: { value: string };
  readonly repo: string;
}

export interface SplitStep0011Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly id: string;
  readonly store: import("@codescan/history").HistoryStore;
  readonly repo: string;
  readonly ossPaths: MutableArray<string>;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
}

export interface SplitStep0012Context {
  readonly agwPaths: MutableArray<string>;
  readonly item: import("@codescan/core").FileItem;
  readonly blocked: { once: boolean };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly signal: AbortSignal;
}

export async function splitStep0013(
  started: { readonly promise: Promise<void>; readonly resolve: () => void },
  signal: AbortSignal,
): Promise<{ status: "error"; code: string }> {
  started.resolve();
  await new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve(), {
      once: true,
    });
  });
  return { status: "error" as const, code: "test-aborted" };
}

export function splitStep0014(): void {
  it("refuses to resume a scan whose lease is alive elsewhere", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(() => expect(store.getScan(id)?.status).toBe("completed"), { timeout: 5000 });

    // A live foreign owner holds the lease and an open run on this scan.
    const live = openHistory(historyPath);
    resources.stores.push(live);
    const liveToken = live.acquireRun(id, "live-owner", 45_000);
    if (liveToken === undefined) throw new Error("expected the run lease");
    live.resumeScan(id, { owner: liveToken });

    await expect(
      manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id }),
    ).rejects.toMatchObject({ code: "scan-already-running" });
    // The live run is untouched: still running, still two run rows.
    expect(store.getScan(id)?.status).toBe("running");
    expect(store.scanRuns(id)).toHaveLength(2);
  });
}

export interface SplitStep0015Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}

export interface SplitStep0018Context {
  readonly item: import("@codescan/core").FileItem;
  readonly blocked: { once: boolean };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly signal: AbortSignal;
}

export interface SplitStep0030Context {
  readonly input: import("../../../stream-activity/wire-detectors.js").DetectorsInput;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
}

export interface SplitStep0032Context {
  readonly manager: import("../run-manager.js").UiRunManager;
  readonly repo: string;
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly store: import("@codescan/history").HistoryStore;
  readonly ossPaths: MutableArray<string>;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
}

export interface SplitType0001 {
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
}

export type SplitType0002 = Readonly<{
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
}>;

export interface SplitStep0033Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}

export interface SplitStep0034Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}

export interface SplitStep0035Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}

export interface SplitStep0036Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}

export interface SplitStep0037Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}

export interface SplitStep0038Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly historyPath: string;
  readonly manifest: ReturnType<
    typeof import("../../../test-utils/ui-api/ui-run-manager.fixture.js").manifestHarness
  >;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
  readonly agwPaths: MutableArray<string>;
  readonly agwCalls: { value: number };
  readonly started: { readonly promise: Promise<void>; readonly resolve: () => void };
  readonly ossPaths: MutableArray<string>;
  readonly repo: string;
}
