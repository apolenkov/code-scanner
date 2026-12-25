// node:fs seam for failure injection: delegates everything to the real
// module; flags force a corp-TOML write failure (typed staging error)
// and an rmSync failure (cleanup must not mask the primary result);
// `rmFailUnder` and `lstatFailUnder` fail every rmSync and lstat whose path
// contains the given part — the permission failures that used to come from
// chmod, which root and Windows ignore; `grownSize` makes fstat under-report
// a file of that size (it "grew" after fstat), `readRequested` sums the
// lengths asked of source-file reads and `collideLeaf` makes opening that
// staging leaf fail with EEXIST (both are node:fs/promises seams below).
import type * as nodeFs from "node:fs";
import type * as nodeFsPromises from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

import { vi } from "vitest";

type NodeFs = typeof nodeFs;
type NodeFsPromises = typeof nodeFsPromises;
type NodeFileHandle = FileHandle;

const eacces = (syscall: string, path: string): TypeError =>
  Object.assign(new TypeError(`EACCES: permission denied, ${syscall} '${path}'`), {
    code: "EACCES",
  });

const configWriteFail = vi.fn<() => boolean>(() => false);
const rmFail = vi.fn<() => boolean>(() => false);
const rmFailUnder = vi.fn<() => string>(() => "");
const lstatFailUnder = vi.fn<() => string>(() => "");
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
  setRmFailUnder: (pathPart: string): void => {
    rmFailUnder.mockReturnValue(pathPart);
  },
  setLstatFailUnder: (pathPart: string): void => {
    lstatFailUnder.mockReturnValue(pathPart);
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
    rmFailUnder.mockReturnValue("");
    lstatFailUnder.mockReturnValue("");
    grownSize.mockReturnValue(-1);
    readRequested.mockClear();
    collideLeaf.mockReturnValue("");
  },
};

const rmMock = (
  mod: NodeFs,
  path: Parameters<NodeFs["rmSync"]>[0],
  options?: Parameters<NodeFs["rmSync"]>[1],
): void => {
  const under = rmFailUnder();
  if (rmFail()) {
    throw new Error("rm failed");
  }
  if (under !== "" && String(path).includes(under)) {
    throw eacces("rm", String(path));
  }
  mod.rmSync(path, options);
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
      rmMock(mod, path, options);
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

const lstatMock = async (
  mod: NodeFsPromises,
  path: Parameters<NodeFsPromises["lstat"]>[0],
): Promise<Awaited<ReturnType<NodeFsPromises["lstat"]>>> => {
  const under = lstatFailUnder();
  if (under !== "" && String(path).includes(under)) {
    throw eacces("lstat", String(path));
  }
  return mod.lstat(path);
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<NodeFsPromises>();
  return {
    ...mod,
    lstat: (path: Parameters<typeof mod.lstat>[0]) => lstatMock(mod, path),
    open: (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => openMock({ mod, path, flags, mode }),
  };
};
