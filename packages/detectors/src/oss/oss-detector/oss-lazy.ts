// One-shot lazy promise: the first caller starts the build, later callers
// share the same deferred promise without mutable fields.
export interface Lazy<T> {
  readonly get: (build: () => Promise<T>) => Promise<T>;
  readonly isStarted: () => boolean;
}

export const lazyOf = <T>(): Lazy<T> => {
  const deferred = Promise.withResolvers<T>();
  const started = new AbortController();
  return {
    get: (build) => {
      if (!started.signal.aborted) {
        started.abort();
        void Promise.resolve()
          .then(build)
          .then(
            (value) => {
              deferred.resolve(value);
            },
            (error: unknown) => {
              deferred.reject(error);
            },
          );
      }
      return deferred.promise;
    },
    isStarted: () => started.signal.aborted,
  };
};
