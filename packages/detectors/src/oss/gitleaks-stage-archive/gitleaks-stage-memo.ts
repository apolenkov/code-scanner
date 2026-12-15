// Promise memo for per-run stage caches: repeated directory checks share one
// in-flight promise without mutable map/set calls.
import { EventEmitter } from "node:events";

export interface StageMemo<V> {
  readonly get: (key: string) => Promise<V> | undefined;
  readonly set: (key: string, value: Promise<V>) => Promise<V>;
}

export interface StageCaches {
  readonly sourceDirs: StageMemo<boolean>;
  readonly targetDirs: StageMemo<unknown>;
}

const stageMemo = <V>(): StageMemo<V> => {
  const emitter = new EventEmitter();
  const entries = (): readonly (readonly [string, Promise<V>])[] =>
    emitter
      .listeners("entry")
      .map((listener) => (listener as () => readonly [string, Promise<V>])());
  return {
    get: (key) => entries().find(([entryKey]) => entryKey === key)?.[1],
    set: (key, value) => {
      emitter.on("entry", () => [key, value] as const);
      return value;
    },
  };
};

export const createStageCaches = (): StageCaches => ({
  sourceDirs: stageMemo(),
  targetDirs: stageMemo(),
});
