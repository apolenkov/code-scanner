import type { HistoryStore } from "@codescan/history";

import type { StateCell } from "../../scan-command/state-cell.js";
import type { StartScanRequest, UiScanQueue } from "../cache-warning/dto.js";

export const BUSY = "scan-already-running";
export const UNAVAILABLE = "run-manager-unavailable";
export const NOT_QUEUED = "not-queued";
export const PREFLIGHT_FAILED = "preflight-failed";
export const DEADLINE_PAST = "deadline-past";
export const QUEUE_FULL = "queue-full";

export interface QueueStartHooks {
  readonly ticketId: string;
  readonly beforeAcquire: () => void;
  readonly acquired: (abort: () => void) => void;
}
export interface QueueDeps {
  readonly store: HistoryStore;
  readonly now: () => number;
  readonly staleMs: number;
  readonly pollIntervalMs: number;
  readonly start: (
    request: StartScanRequest,
    hooks?: QueueStartHooks,
  ) => Promise<{ readonly id: string }>;
}
export interface UiPersistentScanQueue extends UiScanQueue {
  readonly shutdown: () => void;
}

export interface QueueState {
  readonly timer: ReturnType<typeof setTimeout> | undefined;
  readonly launching: boolean;
  readonly closed: boolean;
  readonly abort: (() => void) | undefined;
}

export const emptyQueueState = (): QueueState => ({
  timer: undefined,
  launching: false,
  closed: false,
  abort: undefined,
});

export interface QueueContext {
  readonly deps: QueueDeps;
  readonly state: StateCell<QueueState>;
}
