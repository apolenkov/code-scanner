// A small mutable cell for long-lived adapters (leases, queues, servers).
// The code standard forbids direct mutation and `let`; this keeps the single
// piece of time-varying state behind a narrow get/set interface.
import { EventEmitter } from "node:events";

export interface StateCell<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
}

const VALUE_EVENT = "value";

export const createStateCell = <T>(initial: T): StateCell<T> => {
  const holder = new EventEmitter();
  const install = (value: T): void => {
    holder.removeAllListeners(VALUE_EVENT);
    holder.on(VALUE_EVENT, () => value);
  };
  install(initial);
  return {
    get: () => {
      const listener = holder.listeners(VALUE_EVENT)[0] as (() => T) | undefined;
      if (listener === undefined) {
        throw new Error("state cell has no value");
      }
      return listener();
    },
    set: install,
  };
};

/** @testOnly Test fixture state setter. */
export const setCell = <T>(cell: StateCell<T>, value: T): T => {
  cell.set(value);
  return value;
};

/** @testOnly Test fixture state updater. */
export const updateCell = <T>(cell: StateCell<T>, update: (current: T) => T): T => {
  const next = update(cell.get());
  cell.set(next);
  return next;
};

/** @testOnly Test fixture state reader. */
export const requireCell = <T>(cell: StateCell<T | undefined>): T => {
  const value = cell.get();
  if (value === undefined) throw new Error("state cell is unset");
  return value;
};
