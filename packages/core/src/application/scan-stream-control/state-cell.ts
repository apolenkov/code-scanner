// A small mutable cell for stateful ports (stores, controllers): the state
// value is immutable, the cell only holds a reference to the current one.
export interface StateCell<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
}

export const createStateCell = <T>(initial: T): StateCell<T> => {
  const entries = new WeakMap<object, T>();
  const key = {};
  entries.set(key, initial);
  return {
    get: () => entries.get(key) ?? initial,
    set: (value) => {
      entries.set(key, value);
    },
  };
};
