/** Resolve after `ms`, or as soon as `signal` aborts; the timer is cleared on abort. */
export const waitForDelay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });

/** Read the abort flag without narrowing it across an await boundary. */
export const isAborted = (signal: AbortSignal): boolean => signal.aborted;
