// Cross-process central-history lease: synchronous acquire, periodic
// pulse fencing, and the sanitized failure modes every layer shares.

import type { DetectorId } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { DEFAULT_LOCK_STALE_MS } from "@codescan/history";

const PULSE_INTERVAL_MS = 15_000;
export const CENTRAL_HISTORY_LABEL = "central history";
const BUSY = "busy";
export const UNAVAILABLE = "unavailable";
export const OWNERSHIP_LOST = "ownership-lost";

/** One-line, length-capped text of the underlying failure (an fs or
 * sqlite message names a path or errno, never scan content). */
const MAX_DETAIL = 200;
const describeCause = (cause: unknown): string | undefined => {
  if (cause === undefined) return undefined;
  const line = (cause instanceof Error ? cause.message : "non-error failure")
    .split("\n")[0]
    ?.trim();
  const code =
    cause instanceof Error && "code" in cause && typeof cause.code === "string"
      ? cause.code
      : undefined;
  const full =
    code === undefined || line?.includes(code) === true
      ? (line ?? "")
      : `${code}: ${line ?? ""}`;
  return full.slice(0, MAX_DETAIL) || undefined;
};

export class CentralHistoryError extends Error {
  /** Sanitized underlying failure for the operator, when there is one. */
  readonly detail: string | undefined;

  constructor(
    readonly reason: typeof BUSY | typeof UNAVAILABLE | typeof OWNERSHIP_LOST,
    cause?: unknown,
  ) {
    super(
      reason === BUSY
        ? `another scan owns ${CENTRAL_HISTORY_LABEL}`
        : reason === OWNERSHIP_LOST
          ? `${CENTRAL_HISTORY_LABEL} ownership lost`
          : `${CENTRAL_HISTORY_LABEL} is unavailable`,
    );
    this.name = "CentralHistoryError";
    this.detail = describeCause(cause);
  }
}

export interface CentralRunState {
  runId: number | undefined;
  mode: "scan" | "stream" | undefined;
  streamKey: DetectorId | undefined;
  failure: boolean;
  closed: boolean;
}

export interface CentralRunSession {
  readonly store: HistoryStore;
  readonly scanId: string;
  readonly owner: string;
  readonly state: CentralRunState;
  readonly timer: ReturnType<typeof setInterval>;
  readonly assertOwned: () => void;
  readonly runId: () => number;
}

/** Acquires the cross-process lease synchronously; any failure closes the
 * store so a rejected run never pins the history connection. */
export const acquireCentralLease = (
  store: HistoryStore,
  scanId: string,
  owner: string,
  queueTicketId?: string,
): void => {
  const acquired = (() => {
    try {
      return queueTicketId === undefined
        ? store.acquireRun(scanId, owner, DEFAULT_LOCK_STALE_MS)
        : store.scanQueue.acquire(
            queueTicketId,
            scanId,
            owner,
            DEFAULT_LOCK_STALE_MS,
          );
    } catch (error) {
      try {
        store.close();
      } catch {
        // Keep the sanitized central-history failure.
      }
      throw new CentralHistoryError(UNAVAILABLE, error);
    }
  })();
  if (acquired === undefined) {
    try {
      store.close();
    } catch {
      // The contested lock remains owned by its original process.
    }
    throw new CentralHistoryError(BUSY);
  }
};

const createPulse =
  (
    state: CentralRunState,
    store: HistoryStore,
    owner: string,
    controller: AbortController,
  ) =>
  (): void => {
    if (state.failure || state.closed) return;
    try {
      const result = store.pulseRun(owner);
      if (!result.owned) {
        state.failure = true;
        controller.abort();
      } else if (result.stopRequested) controller.abort();
    } catch {
      state.failure = true;
      controller.abort();
    }
  };

const requireRunId = (state: CentralRunState): number => {
  const value = state.runId;
  if (value === undefined) {
    throw new Error(`${CENTRAL_HISTORY_LABEL} scan has not been opened`);
  }
  return value;
};

/** Builds the pulse-supervised session behind an acquired lease: a first
 * synchronous pulse, then a detached timer — stop requests abort the run
 * without reading as lease loss. */
export const createLeaseSession = (
  store: HistoryStore,
  scanId: string,
  owner: string,
  controller: AbortController,
): CentralRunSession => {
  const state: CentralRunState = {
    runId: undefined,
    mode: undefined,
    streamKey: undefined,
    failure: false,
    closed: false,
  };
  const pulse = createPulse(state, store, owner, controller);
  pulse();
  const timer = setInterval(pulse, PULSE_INTERVAL_MS);
  timer.unref();
  const assertOwned = (): void => {
    pulse();
    if (state.failure) throw new CentralHistoryError(OWNERSHIP_LOST);
  };
  return {
    store,
    scanId,
    owner,
    state,
    timer,
    assertOwned,
    runId: () => requireRunId(state),
  };
};
