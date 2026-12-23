import type { Detector, DetectorResult } from "@codescan/core";

import type { BuiltDetectors, DetectorsInput } from "../../../stream-activity/wire-detectors.js";
import type { MutableArray } from "../../lifecycle/mutable-collections.js";

export interface DeferredSignal {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

export interface SkippedRetryState {
  retry: boolean;
}

export interface SkippedRetryTracking {
  readonly state: SkippedRetryState;
  readonly retried: MutableArray<string>;
  readonly cleaning: DeferredSignal;
  readonly release: DeferredSignal;
}

export interface TailRetryState {
  round: number;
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

export const abortingDetector =
  (started: DeferredSignal): Detector["scan"] =>
  async ({ signal }) => {
    started.resolve();
    await waitForAbort(signal);
    return { status: "error", code: "test-aborted" };
  };

export const neverDrainingDetector =
  (started: DeferredSignal): Detector["scan"] =>
  () => {
    started.resolve();
    return new Promise<never>(() => undefined);
  };

const retryAttempt = (tracking: SkippedRetryTracking, id: string): Promise<DetectorResult> => {
  if (tracking.state.retry) tracking.retried.push(id);
  return Promise.resolve(
    tracking.state.retry
      ? { status: "ok", findings: [] }
      : { status: "error", code: "synthetic-failure" },
  );
};

export const skippedRetryDetectors =
  (tracking: SkippedRetryTracking): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1`,
      scan: () => retryAttempt(tracking, id),
    })),
    close: async () => {
      if (tracking.state.retry && input.streams.length === 1 && input.streams[0] === "agw") {
        tracking.cleaning.resolve();
        await tracking.release.promise;
      }
    },
  });

const tailRetryScan =
  (calls: MutableArray<string>, state: TailRetryState, id: string): Detector["scan"] =>
  ({ item }) => {
    if (id === "agw") calls.push(item.path);
    const failed =
      id === "agw" &&
      item.path !== "checked.ts" &&
      (state.round === 0 || (state.round === 1 && item.path === "b.ts"));
    return Promise.resolve(
      failed ? { status: "error", code: "synthetic-failure" } : { status: "ok", findings: [] },
    );
  };

export const tailRetryDetectors =
  (
    calls: MutableArray<string>,
    state: TailRetryState,
  ): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1`,
      scan: tailRetryScan(calls, state, id),
    })),
    close: () => Promise.resolve(),
  });
