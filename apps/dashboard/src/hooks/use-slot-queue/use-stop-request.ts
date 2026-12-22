import { useReducer } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";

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

interface StopHandlers {
  readonly onSent: (() => void) | undefined;
  readonly onError: (error: unknown) => void;
}

/** Fires the stop request; the caller owns its callbacks, so an exception
 * in `onSent` must not read as a failed stop. */
const requestStop = (api: DashboardApi, scanId: string, handlers: StopHandlers): void => {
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

export interface StopRequestInput {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly onSent?: () => void;
  readonly jobId?: number;
}

interface StopLaunch {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly scope: string;
  readonly onSent: (() => void) | undefined;
  readonly sent: boolean;
  readonly dispatch: React.Dispatch<StopAction>;
}

const stopOnce = (launch: StopLaunch, source: StopSource): void => {
  if (launch.sent) return;
  launch.dispatch({ scope: launch.scope, sent: true });
  requestStop(launch.api, launch.scanId, {
    onSent: launch.onSent,
    onError: (error_: unknown) => {
      launch.dispatch({
        scope: launch.scope,
        sent: false,
        error: toError(error_),
        errorSource: source,
      });
    },
  });
};

export const useStopRequest = ({ api, scanId, onSent, jobId }: StopRequestInput): StopRequest => {
  const [state, dispatch] = useReducer(reduceStop, `${scanId}:initial`, freshStop);
  // A failed detail refresh can temporarily hide run metadata. Keep the
  // current job identity until a known new job or scan replaces it.
  const scope =
    jobId === undefined && state.scope.startsWith(`${scanId}:`)
      ? state.scope
      : `${scanId}:${String(jobId ?? "initial")}`;
  if (state.scope !== scope) dispatch({ scope, reset: true });
  const current = state.scope === scope ? state : freshStop(scope);
  const launch: StopLaunch = { api, scanId, scope, onSent, sent: current.sent, dispatch };
  return {
    stop: (source) => {
      stopOnce(launch, source);
    },
    sent: current.sent,
    error: current.error,
    errorSource: current.errorSource,
  };
};
