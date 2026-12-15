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

export const useResource = <T>(load: () => Promise<T>): Resource<T> => {
  const [entry, setEntry] = useState<Settled<T> | null>(null);
  const [nonce, bumpNonce] = useReducer((tick: number) => tick + 1, 0);

  useEffect(() => {
    const controller = new AbortController();
    load().then(
      (data) => {
        if (!controller.signal.aborted) {
          setEntry({ load, data });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setEntry({ load, error: toError(error) });
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [load, nonce]);

  // A settled entry is only visible while it belongs to the current load —
  // an older resource's data never fills the gap while the new one loads.
  const settled = entry !== null && entry.load === load ? entry : null;

  return {
    data: settled?.data,
    error: settled?.error,
    loading: settled === null,
    reload: bumpNonce,
  };
};
