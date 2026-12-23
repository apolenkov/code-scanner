/** Aborts `pending` when the shared signal fires — the deadline contract. */
export interface AbortErrors {
  readonly aborted: () => Error;
  readonly failed: (aborted: boolean, error: unknown) => Error;
}

export const abortable = <T>(
  pending: Promise<T>,
  signal: AbortSignal,
  errors: AbortErrors,
): Promise<T> => {
  if (signal.aborted) {
    return Promise.reject(errors.aborted());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(errors.aborted());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(errors.failed(signal.aborted, error));
      },
    );
  });
};
