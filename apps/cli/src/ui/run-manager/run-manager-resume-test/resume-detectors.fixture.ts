import type { Detector } from "@codescan/core";

import type { BuiltDetectors, DetectorsInput } from "../../../detectors/wire-detectors.js";
import { createMutableArray, type MutableArray } from "../../../state/mutable-collections.js";
import { setField, updateField } from "../../../test-utils/scan/mutable-fixture.js";
import { deferred } from "../../../test-utils/ui/ui-run-manager.fixture.js";

const TEST_ABORTED = { status: "error", code: "test-aborted" } as const;

export type DeferredSignal = ReturnType<typeof deferred>;

export interface BlockedGroupState {
  once: boolean;
}

export interface StoppedScanTracking {
  readonly started: DeferredSignal;
  readonly agwCalls: { value: number };
  readonly agwPaths: MutableArray<string>;
  readonly ossPaths: MutableArray<string>;
  readonly detectorPathSets: MutableArray<string[]>;
  readonly selectedOssTools: MutableArray<readonly string[] | undefined>;
}

const waitForAbort = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    signal.addEventListener(
      "abort",
      () => {
        resolve();
      },
      { once: true },
    );
  });

export const createStoppedScanTracking = (): StoppedScanTracking => ({
  started: deferred(),
  agwCalls: { value: 0 },
  agwPaths: createMutableArray<string>(),
  ossPaths: createMutableArray<string>(),
  detectorPathSets: createMutableArray<string[]>(),
  selectedOssTools: createMutableArray<readonly string[] | undefined>(),
});

const stoppedScanFor =
  (tracking: StoppedScanTracking, id: string): Detector["scan"] =>
  async ({ signal, item }) => {
    if (id === "agw") tracking.agwPaths.push(item.path);
    if (id === "agw" && tracking.agwCalls.value === 0) {
      updateField(tracking.agwCalls, "value", (currentValue) => currentValue + 1);
      tracking.started.resolve();
      await waitForAbort(signal);
      return TEST_ABORTED;
    }
    if (id === "oss") tracking.ossPaths.push(item.path);
    return { status: "ok", findings: [] };
  };

export const stoppedScanDetectors =
  (tracking: StoppedScanTracking): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => {
    tracking.detectorPathSets.push([...input.trackedPaths].sort((a, b) => a.localeCompare(b)));
    if (input.streams.includes("oss")) tracking.selectedOssTools.push(input.ossTools);
    return {
      detectors: input.streams.map((id) => ({
        id: id,
        version: `${id}@test-v1`,
        scan: stoppedScanFor(tracking, id),
      })),
      close: () => Promise.resolve(),
    };
  };

export const blockedGroupScan =
  (
    started: DeferredSignal,
    blocked: BlockedGroupState,
    agwPaths?: MutableArray<string>,
  ): Detector["scan"] =>
  async ({ item, signal }) => {
    agwPaths?.push(item.path);
    if (item.path !== "zz-last.ts" || blocked.once) {
      return { status: "ok", findings: [] };
    }
    setField(blocked, "once", true);
    started.resolve();
    await waitForAbort(signal);
    return TEST_ABORTED;
  };

const abortingScan =
  (started: DeferredSignal): Detector["scan"] =>
  async ({ signal }) => {
    started.resolve();
    await waitForAbort(signal);
    return TEST_ABORTED;
  };

export const piVersionedAbortingDetectors =
  (
    piSuffix: { value: string },
    started: DeferredSignal,
  ): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1${id === "pi" ? piSuffix.value : ""}`,
      scan: abortingScan(started),
    })),
    close: () => Promise.resolve(),
  });
