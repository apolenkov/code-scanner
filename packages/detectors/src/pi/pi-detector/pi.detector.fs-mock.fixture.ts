// fs/promises seam for failure injection: delegates everything to the
// real module; `mkdtemp` is only counted (pre-abort must not even create
// the profile dir) and `rm` can be forced to fail (cleanup must not
// mask the primary result).
import type * as nodeFsPromises from "node:fs/promises";

import { vi } from "vitest";

const mkdtempRecorder = vi.fn<(prefix: unknown) => void>(() => undefined);
const rmRecorder = vi.fn<(path: string) => void>(() => undefined);
const rmFail = vi.fn<() => boolean>(() => false);
const realRm = vi.fn<(path: string, options?: { readonly recursive?: boolean }) => Promise<void>>();

export const fsPromisesMock = {
  mkdtempCalls: (): number => mkdtempRecorder.mock.calls.length,
  rmTargets: (): readonly string[] => rmRecorder.mock.calls.map(([path]) => path),
  setRmFail: (fail: boolean): void => {
    rmFail.mockReturnValue(fail);
  },
  clear: (): void => {
    mkdtempRecorder.mockClear();
    rmRecorder.mockClear();
    rmFail.mockReturnValue(false);
  },
  drainTargets: async (): Promise<void> => {
    const targets = rmRecorder.mock.calls.map(([path]) => path);
    rmRecorder.mockClear();
    await Promise.all(targets.map((target) => realRm(target, { recursive: true })));
  },
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<typeof nodeFsPromises>();
  realRm.mockImplementation((path, options) => mod.rm(path, { ...options, force: true }));
  return {
    ...mod,
    mkdtemp: (prefix: Parameters<typeof mod.mkdtemp>[0]) => {
      mkdtempRecorder(prefix);
      return mod.mkdtemp(prefix);
    },
    rm: (path: Parameters<typeof mod.rm>[0], options?: Parameters<typeof mod.rm>[1]) => {
      rmRecorder(String(path));
      return rmFail() ? Promise.reject(new Error("rm failed")) : mod.rm(path, options);
    },
  };
};
