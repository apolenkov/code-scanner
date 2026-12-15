// Promise memo for per-run stage caches: repeated directory checks share one
// in-flight promise. A local Map keeps get O(1) and allocates one entry per
// key (an emitter listener per key warns past ten keys and scans linearly).

export interface StageMemo<V> {
  readonly get: (key: string) => Promise<V> | undefined;
  readonly set: (key: string, value: Promise<V>) => Promise<V>;
}

export interface StageCaches {
  readonly sourceDirs: StageMemo<boolean>;
  readonly targetDirs: StageMemo<unknown>;
}

const stageMemo = <V>(): StageMemo<V> => {
  const entries = new Map<string, Promise<V>>();
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value);
      return value;
    },
  };
};

export const createStageCaches = (): StageCaches => ({
  sourceDirs: stageMemo(),
  targetDirs: stageMemo(),
});
