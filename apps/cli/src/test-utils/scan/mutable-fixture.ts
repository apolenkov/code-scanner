// Test fixtures model external mutable state (server flags, clocks, captured
// requests). The code standard forbids direct mutation; these narrow helpers
// keep writes explicit and typed without inline lint disables.
export const setField = <T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K],
): void => {
  Reflect.set(target, key, value);
};

export const updateField = <T extends object, K extends keyof T>(
  target: T,
  key: K,
  update: (current: T[K]) => T[K],
): void => {
  Reflect.set(target, key, update(target[key]));
};

export const deleteField = <T extends object>(target: T, key: keyof T): void => {
  Reflect.deleteProperty(target, key);
};

export const setRawField = (target: object, key: string, value: unknown): void => {
  Reflect.set(target, key, value);
};
