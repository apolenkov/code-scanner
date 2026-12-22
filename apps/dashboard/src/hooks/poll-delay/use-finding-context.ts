/** Context window state: component memory only, no storage.
 * A stale response (a slower earlier request) is ignored via a sequence
 * token; unmount or file/scan change invalidates the token. One request
 * runs at a time through a client queue, and a file-view session cache
 * restores already loaded windows without a new request. */

import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useState } from "react";

import type { DashboardApi } from "../../api/api-context/dashboard-api.js";
import { type ApiError } from "../../api/http-api/http-api.js";
import type { ContextResponse } from "../../api/types.js";

type FindingContextStatus = "idle" | "loading" | "loaded" | "error";

/** File-view session cache: already loaded windows by scan:path:line.
 * Lives in component memory (one cache per file view), never in storage. */
export interface ContextSession {
  readonly get: (key: string) => ContextResponse | undefined;
  readonly put: (key: string, value: ContextResponse) => void;
}

const contextSessionKey = (scanId: string, path: string, line: number): string =>
  `${scanId}:${path}:${String(line)}`;

/** Client queue: one context request at a time, no storm on fast expands.
 * The promise tail lives in a private cell keyed by a unique object. */
const queueTails = new WeakMap<object, Promise<void>>();
const queueKey = {};
const EMPTY_TAIL = Promise.resolve();
queueTails.set(queueKey, EMPTY_TAIL);

const enqueueContext = <T>(run: () => Promise<T>): Promise<T> => {
  const next = (queueTails.get(queueKey) ?? EMPTY_TAIL).then(run);
  queueTails.set(
    queueKey,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
};

/** A context request failure: transport, server refusal, or a plain error. */
export type ContextFailure = ApiError | Error | undefined;

interface FindingContext {
  readonly status: FindingContextStatus;
  readonly data: ContextResponse | undefined;
  readonly error: ContextFailure;
  readonly load: () => void;
  readonly reset: () => void;
}

const toError = (value: unknown): ApiError | Error =>
  value instanceof Error ? value : new Error(String(value));

interface ContextState {
  readonly status: FindingContextStatus;
  readonly data: ContextResponse | undefined;
  readonly error: ContextFailure;
}

const IDLE_STATE: ContextState = { status: "idle", data: undefined, error: undefined };

export interface FindingContextInput {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly path: string;
  readonly line: number;
  readonly session?: ContextSession;
}

interface RequestInput {
  readonly api: DashboardApi;
  readonly scanId: string;
  readonly path: string;
  readonly line: number;
  readonly session: ContextSession | undefined;
  readonly controller: AbortController;
  readonly setState: Dispatch<SetStateAction<ContextState>>;
}

const fetchWhenFresh = (input: RequestInput): Promise<ContextResponse | undefined> =>
  input.controller.signal.aborted
    ? Promise.resolve(undefined)
    : input.api.context(input.scanId, input.path, { line: input.line });

/** One context request: cancellation-guarded, queued, results land when
 * current. A session hit restores without a request; a network hit fills it. */
const requestContext = (input: RequestInput): void => {
  const key = contextSessionKey(input.scanId, input.path, input.line);
  const cached = input.session?.get(key);
  if (cached !== undefined) {
    input.setState({ status: "loaded", data: cached, error: undefined });
    return;
  }
  input.setState({ status: "loading", data: undefined, error: undefined });
  void enqueueContext(() => fetchWhenFresh(input))
    .then((response) => {
      if (response === undefined || input.controller.signal.aborted) {
        return;
      }
      input.session?.put(key, response);
      input.setState({ status: "loaded", data: response, error: undefined });
    })
    .catch((error_: unknown) => {
      if (input.controller.signal.aborted) {
        return;
      }
      input.setState({ status: "error", data: undefined, error: toError(error_) });
    });
};

export const useFindingContext = (input: FindingContextInput): FindingContext => {
  const { api, scanId, path, line, session } = input;
  const [state, setState] = useState<ContextState>(IDLE_STATE);
  const [controller, setController] = useState(() => new AbortController());
  useEffect(
    () => () => {
      controller.abort();
    },
    [controller],
  );
  const load = useCallback((): void => {
    const next = new AbortController();
    setController((current) => {
      current.abort();
      return next;
    });
    requestContext({ api, scanId, path, line, session, controller: next, setState });
  }, [api, scanId, path, line, session]);
  const reset = useCallback((): void => {
    setController((current) => {
      current.abort();
      return new AbortController();
    });
    setState(IDLE_STATE);
  }, []);
  return { status: state.status, data: state.data, error: state.error, load, reset };
};
