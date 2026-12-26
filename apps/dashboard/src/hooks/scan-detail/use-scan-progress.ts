import { useEffect, useReducer } from "react";

import type { DashboardApi } from "../../api/contract/dashboard-api.js";
import { isTerminalStatus } from "../../api/contract/dashboard-api.js";
import { asDone, asProgress } from "../../api/http-api/sse-guards.js";
import type { ApiScanDetail, DoneDto, PhaseEntry, ProgressDto } from "../../api/types.js";
import type { EtaSample } from "../../model/progress/run/eta.js";
import { pushEtaSample } from "../../model/progress/run/eta.js";
import { isAborted, waitForDelay } from "../common/poll-delay.js";

/** Live progress channel for one scan: SSE on /api/scans/:id/progress, with a
 * polling fallback on GET /api/scans/:id when the stream errors or is
 * unavailable. The poll synthesizes the same
 * update shape from scan detail so views don't care which mode is live. */

const DEFAULT_POLL_MS = 2000;
const PHASE_LOG_CAP = 200;

export interface StreamHandlers {
  onProgress: (progress: ProgressDto) => void;
  onDone: (done: DoneDto) => void;
  onError: () => void;
}

/** Opens a progress stream; returns an unsubscribe. EventSource-backed in
 * production, injectable in tests. */
export type OpenStream = (scanId: string, handlers: StreamHandlers) => () => void;

/** Decodes one SSE frame; a malformed payload is reported as a stream
 * error (poll fallback) instead of reaching the views. */
const attempt = <T>(fn: () => T): T | undefined => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};

const guarded =
  <T>(decode: (body: unknown) => T, deliver: (value: T) => void, onError: () => void) =>
  (event: MessageEvent): void => {
    const value = attempt(() => decode(JSON.parse(String(event.data)) as unknown));
    if (value === undefined) {
      onError();
    } else {
      deliver(value);
    }
  };

const openEventSourceStream: OpenStream = (scanId, handlers) => {
  const source = new EventSource(`/api/scans/${scanId}/progress`);
  const fail = (): void => {
    source.close();
    handlers.onError();
  };
  source.addEventListener("progress", guarded(asProgress, handlers.onProgress, fail));
  source.addEventListener(
    "done",
    guarded(
      asDone,
      (done) => {
        handlers.onDone(done);
        source.close();
      },
      fail,
    ),
  );
  source.addEventListener("error", fail);
  return () => {
    source.close();
  };
};

/** Phase log entry with a monotonically increasing seq for stable list keys. */
export interface StampedPhase extends PhaseEntry {
  readonly seq: number;
  readonly at: number;
}

export interface ProgressState {
  readonly mode: "sse" | "poll";
  readonly progress: ProgressDto | null;
  readonly phases: readonly StampedPhase[];
  readonly terminal: DoneDto | null;
  readonly etaSamples: readonly EtaSample[];
}

type ProgressAction = { readonly scanId: string } & (
  | { readonly type: "progress"; readonly progress: ProgressDto }
  | { readonly type: "done"; readonly done: DoneDto }
  | { readonly type: "mode"; readonly mode: "sse" | "poll" }
  | { readonly type: "scan" }
);

interface ReducerState extends ProgressState {
  readonly scanId: string;
  readonly phaseSeq: number;
}

const INITIAL_STATE: ProgressState & { readonly phaseSeq: number } = {
  mode: "sse",
  progress: null,
  phases: [],
  terminal: null,
  phaseSeq: 0,
  etaSamples: [],
};

const stateForScan = (scanId: string): ReducerState => ({
  ...INITIAL_STATE,
  scanId,
});

const reduce = (state: ReducerState, action: ProgressAction): ReducerState => {
  if (action.type !== "scan" && action.scanId !== state.scanId) return state;
  switch (action.type) {
    case "scan":
      return stateForScan(action.scanId);
    case "progress":
      return {
        ...state,
        progress: action.progress,
        phases: [
          ...state.phases,
          {
            ...action.progress.phase,
            seq: state.phaseSeq,
            at: action.progress.at,
          },
        ].slice(-PHASE_LOG_CAP),
        phaseSeq: state.phaseSeq + 1,
        etaSamples: pushEtaSample(state.etaSamples, {
          at: action.progress.at,
          done: action.progress.done,
        }),
      };
    case "done":
      return { ...state, terminal: action.done };
    case "mode":
      return { ...state, mode: action.mode };
  }
};

const detailCounters = (detail: ApiScanDetail): ProgressDto =>
  detail.activeJob ?? {
    done: detail.progress.done,
    total: detail.progress.total,
    perStream: detail.coverage,
    ...(detail.checkedByAll === undefined ? {} : { checkedByAll: detail.checkedByAll }),
    phase: { name: detail.status },
    at: detail.finishedAt ?? detail.startedAt,
  };

const detailToProgress = (detail: ApiScanDetail): ProgressDto => ({
  ...detailCounters(detail),
  ...(detail.gates === undefined ? {} : { gates: detail.gates }),
});

const detailToDone = (detail: ApiScanDetail): DoneDto => ({
  status: detail.status,
  at: detail.finishedAt ?? detail.startedAt,
});

interface ScanProgressDeps {
  readonly api: DashboardApi;
  readonly openStream?: OpenStream;
  readonly pollIntervalMs?: number;
}

interface PollOnceArgs {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly signal: AbortSignal;
  readonly dispatch: (action: ProgressAction) => void;
}

/** One poll tick: detail → synthesized progress, and a done dispatch when
 * the scan settled. */
const pollOnce = async ({ api, scanId, signal, dispatch }: PollOnceArgs): Promise<void> => {
  try {
    const detail = await api.scan(scanId);
    if (signal.aborted) {
      return;
    }
    dispatch({ type: "progress", scanId, progress: detailToProgress(detail) });
    if (
      detail.activeJob === null &&
      (isTerminalStatus(detail.status) || detail.interrupted === true)
    ) {
      dispatch({ type: "done", scanId, done: detailToDone(detail) });
    }
  } catch {
    // A transient read failure must not kill the fallback: keep polling.
  }
};

interface PollFallbackDeps {
  readonly active: boolean;
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly intervalMs: number;
  readonly dispatch: (action: ProgressAction) => void;
}

interface PollLoopArgs {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly intervalMs: number;
  readonly dispatch: (action: ProgressAction) => void;
}

const pollLoop = async (args: PollLoopArgs, signal: AbortSignal): Promise<void> => {
  if (signal.aborted) {
    return;
  }
  await pollOnce({ api: args.api, scanId: args.scanId, signal, dispatch: args.dispatch });
  if (isAborted(signal)) {
    return;
  }
  await waitForDelay(args.intervalMs, signal);
  await pollLoop(args, signal);
};

/** Polling fallback while the SSE stream is unavailable (mode "poll")
 * and the scan hasn't reached a terminal state yet. */
const usePollFallback = ({ active, api, scanId, intervalMs, dispatch }: PollFallbackDeps): void => {
  useEffect(() => {
    if (!active) {
      return;
    }
    const controller = new AbortController();
    // A self-scheduling timeout instead of setInterval: a slow response must
    // not stack overlapping polls.
    void pollLoop({ api, scanId, intervalMs, dispatch }, controller.signal);
    return () => {
      controller.abort();
    };
  }, [active, api, scanId, intervalMs, dispatch]);
};

/** Closed subscriptions cannot deliver events already queued by their source. */
const useProgressSubscription = (
  scanId: string,
  openStream: OpenStream,
  dispatch: (action: ProgressAction) => void,
): void => {
  useEffect(
    function subscribeProgress() {
      const controller = new AbortController();
      const deliver = (action: ProgressAction): void => {
        if (!controller.signal.aborted) dispatch(action);
      };
      const close = openStream(scanId, {
        onProgress: (progress) => {
          deliver({ type: "progress", scanId, progress });
        },
        onDone: (done) => {
          deliver({ type: "done", scanId, done });
        },
        onError: () => {
          deliver({ type: "mode", scanId, mode: "poll" });
        },
      });
      return () => {
        controller.abort();
        close();
      };
    },
    [scanId, openStream, dispatch],
  );
};

export const useScanProgress = (scanId: string, deps: ScanProgressDeps): ProgressState => {
  const { api } = deps;
  const openStream = deps.openStream ?? openEventSourceStream;
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_MS;
  const [state, dispatch] = useReducer(reduce, scanId, stateForScan);
  if (state.scanId !== scanId) dispatch({ type: "scan", scanId });
  const current = state.scanId === scanId ? state : stateForScan(scanId);

  useProgressSubscription(scanId, openStream, dispatch);

  usePollFallback({
    active: current.mode === "poll" && current.terminal === null,
    api,
    scanId,
    intervalMs: pollIntervalMs,
    dispatch,
  });

  return current;
};
