// Per-stream skip plumbing for dashboard gate control. A skipped stream
// short-circuits to `skipped` before any semaphore or detector call, so
// it never holds an admission slot; in-flight calls observe the stream
// signal combined with the run signal and convert to `skipped` instead
// of `error` when it fires.

import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { FileItem } from "../../domain/verdict/file-item.js";
import type { DetectorBatching, DetectorResult } from "../ports/detector.port.js";
import type { ScanDeps } from "../scan-result/scan-types.js";

type SkipDeps = Pick<ScanDeps, "signal" | "streamSkip">;

/** True when the stream must not (re)start work — consulted live. */
export const isStreamSkipped = (deps: SkipDeps, id: DetectorId): boolean =>
  deps.streamSkip?.isSkipped(id) === true;

const streamSignal = (deps: SkipDeps, id: DetectorId): AbortSignal | undefined =>
  deps.streamSkip?.signalFor?.(id);

/** The signal one stream's detector call observes: the run signal
 * combined with the stream's own skip signal when present. */
export const signalForStream = (deps: SkipDeps, id: DetectorId): AbortSignal => {
  const run = deps.signal;
  const stream = streamSignal(deps, id);
  if (run === undefined) return stream ?? new AbortController().signal;
  if (stream === undefined) return run;
  return AbortSignal.any([run, stream]);
};

/** Abort state of one stream: a run stop, its skip flag or its signal. */
export const isStreamAborted = (deps: SkipDeps, id: DetectorId): boolean =>
  deps.signal?.aborted === true ||
  isStreamSkipped(deps, id) ||
  streamSignal(deps, id)?.aborted === true;

const DETECTOR_UNHANDLED = "detector-unhandled";

/** Shared batch call over already-read items: adapter output is
 * untrusted, so a wrong result count fails every input instead of
 * misattributing findings. A throwing adapter cannot kill the run. */
export const batchSafely = (
  batching: DetectorBatching,
  items: readonly FileItem[],
  signal: AbortSignal,
): Promise<readonly DetectorResult[]> => {
  const failed: DetectorResult = {
    status: "error",
    code: DETECTOR_UNHANDLED,
  };
  return batching
    .scanBatch(items.map((item) => ({ item, signal })))
    .then((results) => (results.length === items.length ? results : items.map(() => failed)))
    .catch(() => items.map(() => failed));
};
