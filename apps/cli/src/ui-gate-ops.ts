// Dashboard gate control operations (P3): mid-run skip of one stream,
// tail retry of one stream, and finish-skipped chaining over the skipped
// set. Retry reuses the add-stream job path (ui-add-stream.ts) in retry
// mode — no third execution path.

import type { DetectorId } from "@codescan/core";
import type { HistoryStore, ScanRecord } from "@codescan/history";
import { HistoryOwnershipError } from "@codescan/history";

import {
  runStreamJob,
  type UiAddStreamOperationOptions,
} from "./ui-add-stream.js";
import { UiApiError } from "./ui-api.js";
import type { AddStreamRequest } from "./ui-dto.js";
import { hasStreamTails } from "./ui-resume.js";
import type { RunManager } from "./ui-run-operations.js";
import type { LocalJob } from "./ui-run-operations.js";
import { uiRunError } from "./ui-run-operations.js";

interface GateOps {
  readonly retryOne: (
    scanId: string,
    request: AddStreamRequest,
  ) => Promise<{ readonly jobId: number; readonly done: Promise<void> }>;
}

export const createUiStreamRetryOperation = (
  dependencies: UiAddStreamOperationOptions,
): {
  readonly retryOne: (
    scanId: string,
    request: AddStreamRequest,
  ) => Promise<{ readonly jobId: number; readonly done: Promise<void> }>;
} => ({
  retryOne: (scanId, request) =>
    runStreamJob(dependencies, scanId, request, "retry"),
});

interface GateOpsDeps {
  readonly lifecycle: { readonly closed: boolean };
  readonly store: HistoryStore;
  readonly jobs: Map<string, LocalJob>;
  readonly retry: GateOps;
}

export const requireScan = (
  store: Pick<HistoryStore, "getScan">,
  scanId: string,
): ScanRecord => {
  const record = store.getScan(scanId);
  if (record === undefined) {
    throw new UiApiError("not-found", "scan not found");
  }
  return record;
};

const controllerFor = (job: LocalJob, stream: DetectorId): AbortController => {
  const existing = job.streamControllers.get(stream);
  if (existing !== undefined) return existing;
  const created = new AbortController();
  created.abort();
  job.streamControllers.set(stream, created);
  return created;
};

const ownershipError = (error: unknown): never => {
  if (error instanceof HistoryOwnershipError) {
    throw new UiApiError("not-running", "scan is not running");
  }
  throw error;
};

/** Skips one stream of a running scan: aborts its in-flight calls,
 * marks the v10 ledger, and lets the other streams run to completion. */
export const createSkipStream =
  (deps: GateOpsDeps): RunManager["skipStream"] =>
  (scanId, stream) =>
    Promise.resolve().then(() => {
      const record = requireScan(deps.store, scanId);
      if (!record.streams.includes(stream)) {
        throw new UiApiError(
          "invalid-request",
          `stream "${stream}" is not part of this scan`,
        );
      }
      const job = deps.jobs.get(scanId);
      if (job === undefined) {
        throw new UiApiError("not-running", "scan is not running");
      }
      const skipped = record.streamState?.skipped ?? [];
      if (skipped.includes(stream)) {
        throw uiRunError(
          "stream-not-skippable",
          `stream "${stream}" is already skipped`,
        );
      }
      if (!hasStreamTails(deps.store, scanId, stream)) {
        throw uiRunError(
          "stream-not-skippable",
          `stream "${stream}" already finished`,
        );
      }
      try {
        deps.store.setStreamSkipped(
          scanId,
          [...skipped, stream],
          job.ownerToken,
        );
      } catch (error) {
        ownershipError(error);
      }
      controllerFor(job, stream).abort();
      job.skippedStreams.add(stream);
      return { skipped: stream };
    });

/** Re-runs one stream's tails through the add-stream path in retry mode. */
export const createRetryStream =
  (deps: GateOpsDeps): RunManager["retryStream"] =>
  async (scanId, request) => {
    const { jobId } = await deps.retry.retryOne(scanId, request);
    return { jobId };
  };

const chainStopped = (store: HistoryStore, scanId: string): boolean => {
  const status = store.scanRuns(scanId).at(-1)?.status;
  return status === "stopped-manual" || status === "stopped-deadline";
};

const NO_SKIPPED_MESSAGE = "the scan has no skipped streams to finish";

const firstSkipped = (skipped: readonly string[]): string => {
  const first = skipped[0];
  if (first === undefined) {
    throw new UiApiError("invalid-request", NO_SKIPPED_MESSAGE);
  }
  return first;
};

/** Re-runs every skipped stream, one job at a time. A failed or stopped
 * link ends the chain; the remaining streams stay flagged for later. */
export const createFinishSkipped =
  (deps: GateOpsDeps): RunManager["finishSkipped"] =>
  async (scanId) => {
    const record = requireScan(deps.store, scanId);
    const skipped = record.streamState?.skipped ?? [];
    const first = firstSkipped(skipped);
    const rest = skipped.slice(1);
    if (deps.jobs.has(scanId)) {
      throw new UiApiError(
        "scan-already-running",
        "another scan is already running",
      );
    }
    const launched = await deps.retry.retryOne(scanId, {
      detectorId: first,
    });
    if (rest.length > 0) {
      void continueSkipped(deps, scanId, rest, launched.done).catch(() => {
        // Chain links report through the history ledger; a rejection
        // here would be an unobserved background failure.
      });
    }
    return { jobId: launched.jobId };
  };

const continueSkipped = async (
  deps: GateOpsDeps,
  scanId: string,
  rest: readonly DetectorId[],
  previous: Promise<void>,
): Promise<void> => {
  await previous;
  const [stream, ...tail] = rest;
  if (
    deps.lifecycle.closed ||
    stream === undefined ||
    deps.store.getScan(scanId) === undefined ||
    chainStopped(deps.store, scanId)
  ) {
    return;
  }
  const launched = await deps.retry
    .retryOne(scanId, { detectorId: stream })
    .catch(() => undefined);
  if (launched === undefined) return;
  return continueSkipped(deps, scanId, tail, launched.done);
};
