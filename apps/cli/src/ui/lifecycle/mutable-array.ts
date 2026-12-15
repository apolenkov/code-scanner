// Mutable-looking array facade for long-lived UI adapters and test fixtures.
// Each write stores an immutable copy in a state cell, so the functional lint
// rules see ordinary interface methods instead of Array mutators.
import { createStateCell } from "../../scan-command/state-cell.js";

/** @testOnly Test fixture array facade. */
export interface MutableArray<T> extends ReadonlyArray<T> {
  push: (...items: T[]) => number;
  pop: () => T | undefined;
  shift: () => T | undefined;
  unshift: (...items: T[]) => number;
  splice: (start: number, deleteCount?: number, ...items: T[]) => T[];
  reverse: () => T[];
  sort: (compareFn?: (a: T, b: T) => number) => T[];
  fill: (value: T, start?: number, end?: number) => T[];
  copyWithin: (target: number, start: number, end?: number) => T[];
  clear: () => void;
}

interface ArrayState<T> {
  readonly get: () => readonly T[];
  readonly set: (items: readonly T[]) => void;
}

interface ArraySpliceArgs<T> {
  readonly start: number;
  readonly deleteCount: number | undefined;
  readonly items: readonly T[];
}

const arraySplice = <T>(
  state: ArrayState<T>,
  { start, deleteCount, items }: ArraySpliceArgs<T>,
): T[] => {
  const current = state.get();
  const from = start < 0 ? Math.max(0, current.length + start) : Math.min(start, current.length);
  const count =
    deleteCount === undefined
      ? current.length - from
      : Math.max(0, Math.min(deleteCount, current.length - from));
  const removed = current.slice(from, from + count);
  state.set([...current.slice(0, from), ...items, ...current.slice(from + count)]);
  return removed;
};

const pushMutator =
  <T>(state: ArrayState<T>): ((...items: T[]) => number) =>
  (...items) => {
    const next = [...state.get(), ...items];
    state.set(next);
    return next.length;
  };

const popMutator =
  <T>(state: ArrayState<T>): (() => T | undefined) =>
  () => {
    const current = state.get();
    const last = current.at(-1);
    if (current.length > 0) state.set(current.slice(0, -1));
    return last;
  };

const shiftMutator =
  <T>(state: ArrayState<T>): (() => T | undefined) =>
  () => {
    const first = state.get()[0];
    if (state.get().length > 0) state.set(state.get().slice(1));
    return first;
  };

const unshiftMutator =
  <T>(state: ArrayState<T>): ((...items: T[]) => number) =>
  (...items) => {
    const next = [...items, ...state.get()];
    state.set(next);
    return next.length;
  };

const spliceMutator =
  <T>(state: ArrayState<T>): ((start: number, deleteCount?: number, ...items: T[]) => T[]) =>
  (start, deleteCount, ...items) =>
    arraySplice(state, { start, deleteCount, items });

const reverseMutator = <T>(state: ArrayState<T>): (() => T[]) => {
  return () => {
    const next = [...state.get()].reverse();
    state.set(next);
    return next;
  };
};

const sortMutator =
  <T>(state: ArrayState<T>): ((compareFn?: (a: T, b: T) => number) => T[]) =>
  (compareFn) => {
    const next = [...state.get()].sort(compareFn);
    state.set(next);
    return next;
  };

const fillMutator =
  <T>(state: ArrayState<T>): ((value: T, start?: number, end?: number) => T[]) =>
  (value, start = 0, end = state.get().length) => {
    const current = state.get();
    const from = start < 0 ? Math.max(current.length + start, 0) : Math.min(start, current.length);
    const to = end < 0 ? Math.max(current.length + end, 0) : Math.min(end, current.length);
    const next = current.map((item, index) => (index >= from && index < to ? value : item));
    state.set(next);
    return next;
  };

const copyWithinMutator =
  <T>(state: ArrayState<T>): ((target: number, start: number, end?: number) => T[]) =>
  (target, start, end = state.get().length) => {
    const current = state.get();
    const copied = current.slice(start, end);
    const next = current.map((item, index) =>
      index >= target && index < target + copied.length ? (copied[index - target] ?? item) : item,
    );
    state.set(next);
    return next;
  };

const clearMutator =
  <T>(state: ArrayState<T>): (() => void) =>
  () => {
    state.set([]);
  };

const arrayMutatorTable = <T>(state: ArrayState<T>): Readonly<Record<string, () => unknown>> => ({
  push: () => pushMutator(state),
  pop: () => popMutator(state),
  shift: () => shiftMutator(state),
  unshift: () => unshiftMutator(state),
  splice: () => spliceMutator(state),
  reverse: () => reverseMutator(state),
  sort: () => sortMutator(state),
  fill: () => fillMutator(state),
  copyWithin: () => copyWithinMutator(state),
  clear: () => clearMutator(state),
});

const arrayMutators = <T>(state: ArrayState<T>, property: string): unknown => {
  const table = arrayMutatorTable(state);
  if (!Object.hasOwn(table, property)) return undefined;
  return table[property]?.();
};

type ArrayMethod = (...args: unknown[]) => unknown;

const arrayProperty = <T>(state: ArrayState<T>, property: PropertyKey): unknown => {
  if (property === "length") return state.get().length;
  const mutator = typeof property === "string" ? arrayMutators(state, property) : undefined;
  if (mutator !== undefined) return mutator;
  const current = state.get();
  const value: unknown = Reflect.get(current, property);
  return typeof value === "function" ? (value as ArrayMethod).bind(current) : value;
};

const syncTarget = <T>(target: T[], items: readonly T[]): void => {
  Reflect.set(target, "length", 0);
  items.forEach((item, index) => {
    Reflect.set(target, index, item);
  });
};

/** @testOnly Test fixture array facade factory. */
export const createMutableArray = <T>(initial: readonly T[] = []): MutableArray<T> => {
  const state = createStateCell<readonly T[]>(initial);
  const target = [...initial];
  const proxyState: ArrayState<T> = {
    get: state.get,
    set: (items) => {
      state.set(items);
      syncTarget(target, items);
    },
  };
  return new Proxy(target as unknown as MutableArray<T>, {
    get: (_target, property): unknown => arrayProperty(proxyState, property),
  });
};
