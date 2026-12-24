// Shared state and request shapes for the pi batch execution modules.
import type { DetectorInput, DetectorResult } from "@codescan/core";

import type { PiMessageContext } from "../pi-domain-hint/pi-message.js";
import type { PiBatchLimits, PiModelLimits } from "./pi-batch-pack.js";
import type { BatchResultSlots } from "./pi-batch-results.js";

export interface PiBatchPorts {
  /** The ordinary per-file path — solo members and the package fallback. */
  readonly scanFile: (input: DetectorInput) => Promise<DetectorResult>;
  /** Spawn context bound to the batch skill and its timeout. */
  readonly batchContext: PiMessageContext;
  readonly limits: PiBatchLimits;
  /** Byte cap of the ordinary path: a larger member is never packed. */
  readonly maxFileBytes: number;
  readonly modelLimits: () => Promise<PiModelLimits>;
  readonly version: string;
}

export interface Usage {
  readonly input: number;
  readonly output: number;
}

export interface BatchProgress {
  readonly slots: BatchResultSlots;
  readonly failed: boolean;
}

export interface SubBatchRequest {
  readonly slots: BatchResultSlots;
  readonly inputs: readonly DetectorInput[];
  readonly members: readonly number[];
  readonly ports: PiBatchPorts;
}

export interface FallbackRequest extends SubBatchRequest {
  readonly spent: Usage | undefined;
}

export const setSlot = (
  slots: BatchResultSlots,
  member: number,
  result: DetectorResult,
): BatchResultSlots => slots.fill(result, member, member + 1);

export const tryStep = async (
  slots: BatchResultSlots,
  step: () => Promise<BatchResultSlots>,
): Promise<BatchProgress> => {
  try {
    return { slots: await step(), failed: false };
  } catch {
    return { slots, failed: true };
  }
};
