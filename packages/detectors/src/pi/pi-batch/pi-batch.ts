// Pi batch mode — on by default since ADR 0011, off via `--no-pi-batch`
// (spec detector-pi-agent-batch "Pi batch mode" /
// "batch request and response" / "batch-mode accounting"): a
// `scanBatch` implementation that packs several small files into one
// `/skill:code-secret-scan-batch` call and distributes the verdict — and
// its token usage — back over the members in input order. The package
// call itself is never retried; a package-level failure falls back to
// the ordinary per-file path, and `scanBatch` never throws.

import type { DetectorInput, DetectorResult } from "@codescan/core";

import { executeBatch, resolveLimits } from "./pi-batch-execution.js";
import type { PiBatchPorts } from "./pi-batch-state.js";

export type { PiBatchPorts } from "./pi-batch-state.js";

/**
 * Builds `Detector.batching.scanBatch` for the batch-enabled Pi detector.
 * Returns one result per input in input order and never throws — an
 * internal slip is a bounded `pi-error` per still-unanswered member.
 */
export const createPiBatchScan = (
  ports: PiBatchPorts,
): ((inputs: readonly DetectorInput[]) => Promise<readonly DetectorResult[]>) => {
  const limits = resolveLimits(ports);
  return async (inputs) => {
    const slots = await executeBatch(inputs, ports, limits);
    return inputs.map((_, index) => slots[index] ?? { status: "error" as const, code: "pi-error" });
  };
};
