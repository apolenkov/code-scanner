import { useEffect, useReducer, useState } from "react";

/** Minimal async-resource hook: runs `load` when its stable callback changes
 * or `reload` is invoked. Stale responses are dropped via an
 * AbortController per run, and a settled result only renders while it still
 * belongs to the current `load` — after the resource key changes the hook
 * reports `loading` instead of showing the previous resource. */

export interface Resource<T> {
  readonly data: T | undefined;
  readonly error: Error | undefined;
  readonly loading: boolean;
  readonly reload: () => void;
}

const toError = (value: unknown): Error =>
  value instanceof Error ? value : new Error(String(value));

interface Settled<T> {
  readonly load: () => Promise<T>;
  readonly data?: T;
  readonly error?: Error;
}

/** Starts one run and returns its cancellation: a late answer of a cancelled run is dropped. */
const startLoad = <T>(
  load: () => Promise<T>,
  onSettled: (result: Settled<T>) => void,
): (() => void) => {
  const controller = new AbortController();
  const settle = (result: Settled<T>): void => {
    if (!controller.signal.aborted) onSettled(result);
  };
  load().then(
    (data) => {
      settle({ load, data });
    },
    (error: unknown) => {
      settle({ load, error: toError(error) });
    },
  );
  return () => {
    controller.abort();
  };
};

export const useResource = <T>(
  load: () => Promise<T>,
  recover?: (data: T) => T | undefined,
): Resource<T> => {
  const [entry, setEntry] = useState<Settled<T> | null>(null);
  const [nonce, bumpNonce] = useReducer((tick: number) => tick + 1, 0);

  useEffect(
    () =>
      startLoad(load, (next) => {
        setEntry((previous) => {
          if (next.error === undefined || previous?.load !== load || previous.data === undefined)
            return next;
          const data = recover?.(previous.data);
          return data === undefined ? next : { load, data };
        });
      }),
    [load, nonce, recover],
  );

  const settled = entry !== null && entry.load === load ? entry : null;

  return {
    data: settled?.data,
    error: settled?.error,
    loading: settled === null,
    reload: bumpNonce,
  };
};
