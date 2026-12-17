// node:fs seam for failure injection: delegates everything to the real
// module; flags force a corp-TOML write failure (typed staging error)
// and an rmSync failure (cleanup must not mask the primary result);
// `grownSize` makes fstat under-report a file of that size (it "grew" after
// fstat), `readRequested` sums the lengths asked of source-file reads and
// `collideLeaf` makes opening that staging leaf fail with EEXIST (both are
// node:fs/promises seams below).
import type * as nodeFs from "node:fs";
import type * as nodeFsPromises from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

import { vi } from "vitest";

type NodeFs = typeof nodeFs;
type NodeFsPromises = typeof nodeFsPromises;
type NodeFileHandle = FileHandle;

const configWriteFail = vi.fn<() => boolean>(() => false);
const rmFail = vi.fn<() => boolean>(() => false);
const grownSize = vi.fn<() => number>(() => -1);
const readRequested = vi.fn<(length: number) => void>();
const collideLeaf = vi.fn<() => string>(() => "");

export const fsMock = {
  setConfigWriteFail: (value: boolean): void => {
    configWriteFail.mockReturnValue(value);
  },
  setRmFail: (value: boolean): void => {
    rmFail.mockReturnValue(value);
  },
  setGrownSize: (size: number): void => {
    grownSize.mockReturnValue(size);
  },
  readRequested: (): number => readRequested.mock.calls.reduce((sum, [length]) => sum + length, 0),
  clearReadRequested: (): void => {
    readRequested.mockClear();
  },
  setCollideLeaf: (leaf: string): void => {
    collideLeaf.mockReturnValue(leaf);
  },
  reset: (): void => {
    configWriteFail.mockReturnValue(false);
    rmFail.mockReturnValue(false);
    grownSize.mockReturnValue(-1);
    readRequested.mockClear();
    collideLeaf.mockReturnValue("");
  },
};

export const mockNodeFs = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<NodeFs>();
  return {
    ...mod,
    writeFileSync: (
      path: Parameters<typeof mod.writeFileSync>[0],
      data: Parameters<typeof mod.writeFileSync>[1],
      options?: Parameters<typeof mod.writeFileSync>[2],
    ) => {
      if (configWriteFail() && String(path).endsWith("corp-gitleaks.toml")) {
        throw new Error("config write failed");
      }
      mod.writeFileSync(path, data, options);
    },
    rmSync: (
      path: Parameters<typeof mod.rmSync>[0],
      options?: Parameters<typeof mod.rmSync>[1],
    ) => {
      if (rmFail()) {
        throw new Error("rm failed");
      }
      mod.rmSync(path, options);
    },
  };
};

interface OpenArgs {
  readonly mod: NodeFsPromises;
  readonly path: Parameters<NodeFsPromises["open"]>[0];
  readonly flags: Parameters<NodeFsPromises["open"]>[1];
  readonly mode: Parameters<NodeFsPromises["open"]>[2];
}

const proxyHandle = (handle: NodeFileHandle): NodeFileHandle =>
  new Proxy(handle, {
    get: (target, key) => {
      if (key === "stat") {
        return async () => {
          const stat = await target.stat();
          return stat.size === grownSize()
            ? new Proxy(stat, {
                get: (statTarget, statKey) =>
                  statKey === "size"
                    ? 0
                    : (Reflect.get(statTarget, statKey, statTarget) as unknown),
              })
            : stat;
        };
      }
      if (key === "read") {
        return (...args: [Buffer, number, number, number | null]) => {
          readRequested(args[2]);
          return target.read(...args);
        };
      }
      const value = Reflect.get(target, key, target) as unknown;
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });

const openMock = async ({ mod, path, flags, mode }: OpenArgs): Promise<NodeFileHandle> => {
  // A staging leaf that already exists — what a case/NFC-colliding
  // tracked twin produces on a case-insensitive volume.
  const leaf = collideLeaf();
  if (leaf !== "" && String(path).endsWith(`/repo/${leaf}`)) {
    throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
  }
  const handle = await mod.open(path, flags, mode);
  return proxyHandle(handle);
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<NodeFsPromises>();
  return {
    ...mod,
    open: (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => openMock({ mod, path, flags, mode }),
  };
};
