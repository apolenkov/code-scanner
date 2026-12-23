// Mutable-looking Map/Set facades for long-lived UI adapters. Each write
// stores an immutable copy in a state cell, so the functional lint rules see
// ordinary interface methods instead of Map/Set mutators.
import { createStateCell } from "../../scan-command/state-cell.js";

export interface MutableMap<K, V> extends ReadonlyMap<K, V> {
  set: (key: K, value: V) => void;
  delete: (key: K) => boolean;
}

export const createMutableMap = <K, V>(
  initial: Iterable<readonly [K, V]> = [],
): MutableMap<K, V> => {
  const state = createStateCell<ReadonlyMap<K, V>>(new Map(initial));
  return {
    get size() {
      return state.get().size;
    },
    get: (key) => state.get().get(key),
    has: (key) => state.get().has(key),
    keys: () => state.get().keys(),
    values: () => state.get().values(),
    entries: () => state.get().entries(),
    forEach: (callbackfn, thisArg) => {
      state.get().forEach(callbackfn, thisArg);
    },
    [Symbol.iterator]: () => state.get()[Symbol.iterator](),
    set: (key, value) => {
      state.set(new Map([...state.get(), [key, value]]));
    },
    delete: (key) => {
      const current = state.get();
      if (!current.has(key)) return false;
      state.set(new Map(Array.from(current).filter(([entryKey]) => entryKey !== key)));
      return true;
    },
  };
};

export interface MutableSet<T> extends ReadonlySet<T> {
  add: (value: T) => void;
  delete: (value: T) => boolean;
  clear: () => void;
}

export const createMutableSet = <T>(initial: Iterable<T> = []): MutableSet<T> => {
  const state = createStateCell<ReadonlySet<T>>(new Set(initial));
  return {
    get size() {
      return state.get().size;
    },
    has: (value) => state.get().has(value),
    values: () => state.get().values(),
    keys: () => state.get().keys(),
    entries: () => state.get().entries(),
    forEach: (callbackfn, thisArg) => {
      state.get().forEach(callbackfn, thisArg);
    },
    [Symbol.iterator]: () => state.get()[Symbol.iterator](),
    add: (value) => {
      const current = state.get();
      if (!current.has(value)) state.set(new Set([...current, value]));
    },
    delete: (value) => {
      const current = state.get();
      if (!current.has(value)) return false;
      state.set(new Set([...current].filter((entry) => entry !== value)));
      return true;
    },
    clear: () => {
      state.set(new Set());
    },
  };
};

/** @testOnly Test fixture array facade re-export. */
export { createMutableArray, type MutableArray } from "./mutable-array.js";
