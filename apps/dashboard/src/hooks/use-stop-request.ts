import { useCallback, useReducer, useRef } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

/** Which of the two Stop entry points launched the request — the failure
 * alert renders next to it alone, never as two competing announcements. */
export type StopSource = "header" | "panel";

export interface StopRequest {
  readonly stop: (source: StopSource) => void;
  readonly sent: boolean;
  readonly error: Error | undefined;
  readonly errorSource: StopSource | undefined;
}

/** Stop request for the panel's Stop entry point (CS-AUD-50): a failed
 * POST surfaces a visible error and releases the pending flag, so the
 * button does not stay "stopping". The in-flight ref is a synchronous
 * guard — React's disabled state commits only after the click, so `sent`
 * alone cannot stop a second activation in the same window. */
/** Fires the stop request; the caller owns its callbacks, so an exception
 * in `onSent` must not read as a failed stop. */
const requestStop = (
  api: DashboardApi,
  scanId: string,
  handlers: {
    readonly onSent: (() => void) | undefined;
    readonly onError: (error: unknown) => void;
    readonly onSettled: () => void;
  },
): void => {
  void api
    .stopScan(scanId)
    .then(() => {
      try {
        handlers.onSent?.();
      } catch {
        // Ignored on purpose.
      }
    })
    .catch((error_: unknown) => {
      handlers.onError(error_);
    })
    .finally(() => {
      handlers.onSettled();
    });
};

interface StopState {
  readonly scope: string;
  readonly sent: boolean;
  readonly error: Error | undefined;
  readonly errorSource: StopSource | undefined;
}

const freshStop = (scope: string): StopState => ({
  scope,
  sent: false,
  error: undefined,
  errorSource: undefined,
});

type StopAction =
  | { readonly scope: string; readonly reset: true }
  | {
      readonly scope: string;
      readonly sent: boolean;
      readonly error?: Error;
      readonly errorSource?: StopSource;
    };

const reduceStop = (state: StopState, action: StopAction): StopState => {
  if ("reset" in action) return freshStop(action.scope);
  if (action.scope !== state.scope) return state;
  return {
    scope: state.scope,
    sent: action.sent,
    error: action.error,
    errorSource: action.errorSource,
  };
};

const useStopDispatch = (
  api: DashboardApi,
  scanId: string,
  scope: string,
  onSent: (() => void) | undefined,
  dispatch: React.Dispatch<StopAction>,
): StopRequest["stop"] => {
  const inFlight = useRef<string | null>(null);
  return useCallback(
    (source: StopSource): void => {
      if (inFlight.current === scope) return;
      inFlight.current = scope;
      dispatch({ scope, sent: true });
      requestStop(api, scanId, {
        onSent,
        onError: (error_: unknown) => {
          dispatch({
            scope,
            sent: false,
            error: toError(error_),
            errorSource: source,
          });
        },
        onSettled: () => {
          if (inFlight.current === scope) inFlight.current = null;
        },
      });
    },
    [api, scanId, onSent, scope, dispatch],
  );
};

export const useStopRequest = (
  api: DashboardApi,
  scanId: string,
  onSent?: () => void,
  jobId?: number,
): StopRequest => {
  const [state, dispatch] = useReducer(
    reduceStop,
    `${scanId}:initial`,
    freshStop,
  );
  // A failed detail refresh can temporarily hide run metadata. Keep the
  // current job identity until a known new job or scan replaces it.
  const scope =
    jobId === undefined && state.scope.startsWith(`${scanId}:`)
      ? state.scope
      : `${scanId}:${jobId ?? "initial"}`;
  if (state.scope !== scope) dispatch({ scope, reset: true });
  const current = state.scope === scope ? state : freshStop(scope);
  const stop = useStopDispatch(api, scanId, scope, onSent, dispatch);
  return {
    stop,
    sent: current.sent,
    error: current.error,
    errorSource: current.errorSource,
  };
};
