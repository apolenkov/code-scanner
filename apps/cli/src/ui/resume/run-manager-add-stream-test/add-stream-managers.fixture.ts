import type { HistoryStore } from "@codescan/history";

import {
  builder,
  env,
  manifestHarness,
  preflightDeps,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { MutableArray } from "../../lifecycle/mutable-collections.js";
import { createUiRunManager, type UiRunManager } from "../run-manager.js";

export interface StartedSignal {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

interface InterruptedBatchState {
  readonly started: StartedSignal;
  readonly piSuffix: { value: string };
}

export const createPiCaptureManager = (
  store: HistoryStore,
  historyPath: string,
  calls: MutableArray<string>,
): UiRunManager =>
  createUiRunManager({
    store,
    historyPath,
    env: env(),
    warn: () => undefined,
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: ({ item }) => {
          if (id === "pi") calls.push(item.path);
          return Promise.resolve({ status: "ok", findings: [] });
        },
      })),
      close: () => Promise.resolve(),
    }),
  });

interface PathScanFinding {
  kind: "internal-domain";
  span: { startLine: number; endLine: number };
  excerpt: string;
  confidence: "high";
  detectorVersion: string;
}

interface PathScanResult {
  status: "ok";
  findings: PathScanFinding[];
}

const recordPathScan = (
  scannedPathSets: MutableArray<string[]>,
  paths: readonly string[] | undefined,
): Promise<PathScanResult> => {
  const groupPaths = [...(paths ?? [])];
  scannedPathSets.push(groupPaths);
  return Promise.resolve({
    status: "ok" as const,
    findings:
      groupPaths.includes("a.ts") && groupPaths.includes("b.ts")
        ? [
            {
              kind: "internal-domain" as const,
              span: { startLine: 1, endLine: 1 },
              excerpt: "synthetic-marker.invalid",
              confidence: "high" as const,
              detectorVersion: "oss@test-v1",
            },
          ]
        : [],
  });
};

export const createPathDriftManager = (
  store: HistoryStore,
  historyPath: string,
  scannedPathSets: MutableArray<string[]>,
): UiRunManager =>
  createUiRunManager({
    store,
    historyPath,
    env: env(),
    warn: () => undefined,
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        dependsOnPaths: true,
        scan: ({ paths }) => recordPathScan(scannedPathSets, paths),
      })),
      close: () => Promise.resolve(),
    }),
  });

type InterruptibleScanResult =
  | { status: "error"; code: string; findings?: never }
  | { status: "ok"; findings: never[]; code?: never };

const interruptibleScan = async (
  id: string,
  started: StartedSignal,
  signal: AbortSignal,
): Promise<InterruptibleScanResult> => {
  if (id === "pi") {
    started.resolve();
    await new Promise<void>((resolve) => {
      signal.addEventListener(
        "abort",
        () => {
          resolve();
        },
        { once: true },
      );
    });
    return { status: "error" as const, code: "test-aborted" };
  }
  return { status: "ok" as const, findings: [] };
};

export const createBinarySkipManager = (
  store: HistoryStore,
  historyPath: string,
  started: StartedSignal,
): UiRunManager =>
  createUiRunManager({
    store,
    historyPath,
    env: env(),
    warn: () => undefined,
    preflightDeps,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1`,
        scan: ({ signal }) => interruptibleScan(id, started, signal),
      })),
      close: () => Promise.resolve(),
    }),
  });

/**
 * The builder's pi version models the identity of the binary that recorded
 * the stream run (per-file) versus the current default-on build; the base
 * scan itself never ran pi, so the scan-level fingerprint check does not
 * fire — the stream-level one must.
 */
export const createInterruptedBatchPiManager = (
  store: HistoryStore,
  historyPath: string,
  state: InterruptedBatchState,
): UiRunManager => {
  const manifest = manifestHarness();
  return createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    ...manifest,
    buildDetectors: (input) => ({
      detectors: input.streams.map((id) => ({
        id,
        version: `${id}@test-v1${id === "pi" ? state.piSuffix.value : ""}`,
        scan: ({ signal }) => interruptibleScan(id, state.started, signal),
      })),
      close: () => Promise.resolve(),
    }),
  });
};

export const createExportManager = (store: HistoryStore, historyPath: string): UiRunManager =>
  createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: builder(),
  });
