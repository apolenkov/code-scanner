import { useEffect, useReducer, useState } from "react";

import { isAborted, waitForDelay } from "./poll-delay.js";

/** Minimal async-resource hook: runs `load` when its stable callback changes
 * or `reload` is invoked. Stale responses are dropped via an
 * AbortController per run, and a settled result only renders while it still
 * belongs to the current `load` — after the resource key changes the hook
 * reports `loading` instead of showing the previous resource. Optional polling
 * waits for the last read to settle before scheduling the next one. */

export interface Resource<T> {
  readonly data: T | undefined;
  readonly error: Error | undefined;
  readonly refreshError?: Error;
  readonly loading: boolean;
  readonly reload: () => void;
}

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

interface Settled<T> {
  readonly load: () => Promise<T>;
  readonly data?: T;
  readonly error?: Error;
  readonly refreshError?: Error;
}

/** Starts one run and returns its cancellation: a late answer of a cancelled run is dropped. */
const startLoad = <T>(
  load: () => Promise<T>,
  onSettled: (result: Settled<T>) => void,
  pollIntervalMs: number | undefined,
): (() => void) => {
  const controller = new AbortController();
  const settle = (result: Settled<T>): void => {
    if (!controller.signal.aborted) onSettled(result);
  };
  const run = async (): Promise<void> => {
    await load().then(
      (data) => {
        settle({ load, data });
      },
      (error: unknown) => {
        settle({ load, error: toError(error) });
      },
    );
    if (pollIntervalMs === undefined || controller.signal.aborted) return;
    await waitForDelay(pollIntervalMs, controller.signal);
    if (!isAborted(controller.signal)) void run();
  };
  void run();
  return () => {
    controller.abort();
  };
};

const recoverEntry = <T>(
  previous: Settled<T> | null,
  next: Settled<T>,
  recover?: (data: T) => T | undefined,
): Settled<T> => {
  if (next.error === undefined || previous?.load !== next.load || previous.data === undefined)
    return next;
  const data = recover?.(previous.data);
  return data === undefined ? next : { load: next.load, data, refreshError: next.error };
};

export const useResource = <T>(
  load: () => Promise<T>,
  recover?: (data: T) => T | undefined,
  pollIntervalMs?: number,
): Resource<T> => {
  const [entry, setEntry] = useState<Settled<T> | null>(null);
  const [nonce, bumpNonce] = useReducer((tick: number) => tick + 1, 0);

  useEffect(
    () =>
      startLoad(
        load,
        (next) => {
          setEntry((previous) => recoverEntry(previous, next, recover));
        },
        pollIntervalMs,
      ),
    [load, nonce, recover, pollIntervalMs],
  );

  const settled = entry !== null && entry.load === load ? entry : null;

  return {
    data: settled?.data,
    error: settled?.error,
    ...(settled?.refreshError === undefined ? {} : { refreshError: settled.refreshError }),
    loading: settled === null,
    reload: bumpNonce,
  };
};
