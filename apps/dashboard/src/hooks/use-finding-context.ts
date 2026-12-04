/** Context window state: component memory only, no storage.
 * A stale response (a slower earlier request) is ignored via a sequence
 * counter; unmount or file/scan change invalidates the sequence. One
 * request runs at a time through a client queue, and a file-view session
 * map restores already loaded windows without a new request. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DashboardApi } from "../api/dashboard-api.js";
import { ApiError } from "../api/http-api.js";
import type { ContextResponse } from "../api/types.js";

type FindingContextStatus = "idle" | "loading" | "loaded" | "error";

/** File-view session cache: already loaded windows by scan:path:line.
 * Lives in component memory (one map per file view), never in storage. */
export type ContextSession = Map<string, ContextResponse>;

const contextSessionKey = (
  scanId: string,
  path: string,
  line: number,
): string => `${scanId}:${path}:${line}`;

/** Client queue: one context request at a time, no storm on fast expands. */
// eslint-disable-next-line no-restricted-syntax -- queue tail advances per request
let queueTail: Promise<void> = Promise.resolve();

const enqueueContext = <T>(run: () => Promise<T>): Promise<T> => {
  const next = queueTail.then(run);
  queueTail = next.then(
    () => undefined,
    () => undefined,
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

interface Flight {
  readonly begin: () => number;
  readonly current: () => number;
  readonly invalidate: () => void;
}

/** In-flight bookkeeping: a sequence counter only; stale responses are
 * ignored by comparing against the latest sequence. */
const useFlight = (): Flight => {
  const seq = useRef(0);
  const begin = useCallback((): number => {
    seq.current += 1;
    return seq.current;
  }, []);
  const current = useCallback((): number => seq.current, []);
  const invalidate = useCallback((): void => {
    seq.current += 1;
  }, []);
  return useMemo(
    () => ({ begin, current, invalidate }),
    [begin, current, invalidate],
  );
};

const isFresh = (flight: Flight, mine: number): boolean =>
  mine === flight.current();

interface ContextSettle {
  readonly setStatus: (status: FindingContextStatus) => void;
  readonly setData: (data: ContextResponse | undefined) => void;
  readonly setError: (error: ContextFailure) => void;
}

/** Queued fetch: a closed card, a file change or an unmount invalidates
 * the flight (reset/invalidate), so the request never starts then. */
const fetchWhenFresh = (
  api: DashboardApi,
  scanId: string,
  path: string,
  line: number,
  flight: Flight,
  mine: number,
): Promise<ContextResponse | undefined> => {
  if (!isFresh(flight, mine)) {
    return Promise.resolve(undefined);
  }
  return api.context(scanId, path, line);
};

/** Session branch of one request: restore without a network round trip.
 * True when the session answered and no queued fetch is needed. */
const restoreSession = (
  cached: ContextResponse | undefined,
  flight: Flight,
  settle: ContextSettle,
): boolean => {
  if (cached === undefined) {
    return false;
  }
  const mine = flight.begin();
  if (isFresh(flight, mine)) {
    settle.setData(cached);
    settle.setError(undefined);
    settle.setStatus("loaded");
  }
  return true;
};

/** One context request: sequence-guarded, queued, results land when fresh.
 * A session hit restores without a request; a network hit fills the session. */
const requestContext = (
  api: DashboardApi,
  scanId: string,
  path: string,
  line: number,
  flight: Flight,
  settle: ContextSettle,
  session: ContextSession | undefined,
): void => {
  const key = contextSessionKey(scanId, path, line);
  if (restoreSession(session?.get(key), flight, settle)) {
    return;
  }
  const mine = flight.begin();
  settle.setStatus("loading");
  settle.setError(undefined);
  void enqueueContext(() =>
    fetchWhenFresh(api, scanId, path, line, flight, mine),
  )
    .then((response) => {
      if (response === undefined) {
        return;
      }
      if (isFresh(flight, mine)) {
        session?.set(key, response);
        settle.setData(response);
        settle.setStatus("loaded");
      }
    })
    .catch((error_: unknown) => {
      if (isFresh(flight, mine)) {
        settle.setError(toError(error_));
        settle.setStatus("error");
      }
    });
};

export const useFindingContext = (
  api: DashboardApi,
  scanId: string,
  path: string,
  line: number,
  session?: ContextSession,
): FindingContext => {
  const [status, setStatus] = useState<FindingContextStatus>("idle");
  const [data, setData] = useState<ContextResponse | undefined>(undefined);
  const [error, setError] = useState<ApiError | Error | undefined>(undefined);
  const flight = useFlight();
  const load = useCallback((): void => {
    requestContext(
      api,
      scanId,
      path,
      line,
      flight,
      {
        setStatus,
        setData,
        setError,
      },
      session,
    );
  }, [api, scanId, path, line, flight, session]);
  const reset = useCallback((): void => {
    flight.invalidate();
    setData(undefined);
    setError(undefined);
    setStatus("idle");
  }, [flight]);
  useEffect(
    () => () => {
      flight.invalidate();
    },
    [flight, scanId, path, line],
  );
  return { status, data, error, load, reset };
};
