// Cross-process central-history lease: synchronous acquire, periodic
// pulse fencing, and the sanitized failure modes every layer shares.

import type { DetectorId } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { DEFAULT_LOCK_STALE_MS } from "@codescan/history";

import { defineErrorType } from "../args/error-type.js";
import { createStateCell, type StateCell } from "../scan-command/state-cell.js";

const PULSE_INTERVAL_MS = 15_000;
export const CENTRAL_HISTORY_LABEL = "central history";
const BUSY = "busy";
export const UNAVAILABLE = "unavailable";
export const OWNERSHIP_LOST = "ownership-lost";

export type CentralHistoryReason = typeof BUSY | typeof UNAVAILABLE | typeof OWNERSHIP_LOST;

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
    code === undefined || line?.includes(code) === true ? (line ?? "") : `${code}: ${line ?? ""}`;
  return full.slice(0, MAX_DETAIL) || undefined;
};

const messageForReason = (reason: CentralHistoryReason): string => {
  if (reason === BUSY) return `another scan owns ${CENTRAL_HISTORY_LABEL}`;
  if (reason === OWNERSHIP_LOST) return `${CENTRAL_HISTORY_LABEL} ownership lost`;
  return `${CENTRAL_HISTORY_LABEL} is unavailable`;
};

export interface CentralHistoryError extends Error {
  /** Sanitized underlying failure for the operator, when there is one. */
  readonly detail: string | undefined;
  readonly name: "CentralHistoryError";
  readonly reason: CentralHistoryReason;
}

export const CentralHistoryError = defineErrorType<
  [reason: CentralHistoryReason, cause?: unknown],
  CentralHistoryError
>("CentralHistoryError", ([reason, cause], make) =>
  Object.assign(make(messageForReason(reason)), {
    reason,
    detail: describeCause(cause),
  }),
);

export const isCentralHistoryError = (error: unknown): error is CentralHistoryError =>
  error instanceof Error && error.name === "CentralHistoryError";

export interface CentralRunState {
  readonly runId: number | undefined;
  readonly mode: "scan" | "stream" | undefined;
  readonly streamKey: DetectorId | undefined;
  readonly failure: boolean;
  readonly closed: boolean;
}

export interface CentralRunSession {
  readonly store: HistoryStore;
  readonly scanId: string;
  readonly owner: string;
  readonly readState: () => CentralRunState;
  readonly updateState: (change: (state: CentralRunState) => CentralRunState) => CentralRunState;
  readonly timer: ReturnType<typeof setInterval>;
  readonly assertOwned: () => void;
  readonly runId: () => number;
}

interface LeaseSessionInput {
  readonly store: HistoryStore;
  readonly scanId: string;
  readonly owner: string;
  readonly controller: AbortController;
}

const closeQuietly = (store: HistoryStore): void => {
  try {
    store.close();
  } catch {
    // Keep the sanitized central-history failure.
  }
};

/** Acquires the cross-process lease synchronously; any failure closes the
 * store so a rejected run never pins the history connection. */
export interface AcquireCentralLeaseInput {
  readonly store: HistoryStore;
  readonly scanId: string;
  readonly owner: string;
  readonly queueTicketId?: string;
}

export const acquireCentralLease = ({
  store,
  scanId,
  owner,
  queueTicketId,
}: AcquireCentralLeaseInput): void => {
  const acquired = (() => {
    try {
      return queueTicketId === undefined
        ? store.acquireRun(scanId, owner, DEFAULT_LOCK_STALE_MS)
        : store.scanQueue.acquire(queueTicketId, scanId, owner, DEFAULT_LOCK_STALE_MS);
    } catch (error) {
      closeQuietly(store);
      throw new CentralHistoryError(UNAVAILABLE, error);
    }
  })();
  if (acquired === undefined) {
    closeQuietly(store);
    throw new CentralHistoryError(BUSY);
  }
};

interface PulseDeps {
  readonly state: StateCell<CentralRunState>;
  readonly store: HistoryStore;
  readonly owner: string;
  readonly controller: AbortController;
}

const markFailure = (deps: PulseDeps): void => {
  deps.state.set({ ...deps.state.get(), failure: true });
  deps.controller.abort();
};

const pulseOnce = (deps: PulseDeps): void => {
  const state = deps.state.get();
  if (state.failure || state.closed) return;
  try {
    const result = deps.store.pulseRun(deps.owner);
    if (!result.owned) {
      markFailure(deps);
    } else if (result.stopRequested) {
      deps.controller.abort();
    }
  } catch {
    markFailure(deps);
  }
};

const requireRunId = (state: CentralRunState): number => {
  if (state.runId === undefined) {
    throw new Error(`${CENTRAL_HISTORY_LABEL} scan has not been opened`);
  }
  return state.runId;
};

const initialState = (): CentralRunState => ({
  runId: undefined,
  mode: undefined,
  streamKey: undefined,
  failure: false,
  closed: false,
});

/** Builds the pulse-supervised session behind an acquired lease: a first
 * synchronous pulse, then a detached timer — stop requests abort the run
 * without reading as lease loss. */
export const createLeaseSession = (input: LeaseSessionInput): CentralRunSession => {
  const { store, scanId, owner, controller } = input;
  const state = createStateCell(initialState());
  const pulse = (): void => {
    pulseOnce({ state, store, owner, controller });
  };
  pulse();
  const timer = setInterval(pulse, PULSE_INTERVAL_MS);
  timer.unref();
  const assertOwned = (): void => {
    pulse();
    if (state.get().failure) throw new CentralHistoryError(OWNERSHIP_LOST);
  };
  return {
    store,
    scanId,
    owner,
    readState: state.get,
    updateState: (change) => {
      const next = change(state.get());
      state.set(next);
      return next;
    },
    timer,
    assertOwned,
    runId: () => requireRunId(state.get()),
  };
};
