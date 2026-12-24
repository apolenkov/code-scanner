import type * as nodeFsPromises from "node:fs/promises";

import { setField } from "./mutable-fixture.js";

export interface RealpathSwap {
  readonly at: string;
  readonly run: () => Promise<void>;
}

const state: { readonly swap: RealpathSwap | undefined } = { swap: undefined };

export const setRealpathSwap = (swap: RealpathSwap | undefined): void => {
  setField(state, "swap", swap);
};

export const wrapRealpathRace = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<typeof nodeFsPromises>();
  const wrapped = async (
    path: Parameters<typeof mod.realpath>[0],
    options?: Parameters<typeof mod.realpath>[1],
  ) => {
    const resolved = await mod.realpath(path, options);
    const swap = state.swap;
    if (String(path) === swap?.at) {
      setField(state, "swap", undefined);
      await swap.run();
    }
    return resolved;
  };
  return { ...mod, realpath: wrapped };
};
