// node:fs/promises seam: everything delegates to the real module.
// `fifoSwap`: `open` on its target first replaces the verified leaf with a
// writerless FIFO, then performs the real open — the exact lstat→open
// window where a blocking O_RDONLY would never return. `afterOpen` runs
// right after a real open resolves (the pathname-replacement window);
// `lstatCalls` counts every lstat the staging pass makes. `delayOpen` holds
// the open of one path back; `foldTargets` makes O_EXCL creation treat
// names that differ only by case/NFC as one leaf, as a case-insensitive
// volume does, on any host filesystem. `eaccesOpen` and `eaccesMkdir` make
// the next open whose path ends with the given suffix and the next mkdir
// fail with EACCES: the permission failures reproduce without relying on
// chmod, which root and Windows ignore.
import type * as nodeFsPromises from "node:fs/promises";

import { vi } from "vitest";

type NodeFsPromises = typeof nodeFsPromises;
type OpenPath = Parameters<NodeFsPromises["open"]>[0];
type OpenFlags = Parameters<NodeFsPromises["open"]>[1];

interface DelayOpen {
  readonly path: string;
  readonly ms: number;
}

interface FifoSwap {
  readonly target: string;
  readonly mkfifo: string;
}

const eacces = (path: string): TypeError =>
  Object.assign(new TypeError(`EACCES: permission denied, '${path}'`), { code: "EACCES" });

const delayOpen = vi.fn<(path: string) => DelayOpen | undefined>(() => undefined);
const foldTargets = vi.fn<() => boolean>(() => false);
const claimed = vi.fn<(key: string) => void>();
const fifoSwap = vi.fn<(path: string) => FifoSwap | undefined>(() => undefined);
const openFlags = vi.fn<(flags: number) => void>();
const afterOpen = vi.fn<(path: string) => void>(() => undefined);
const lstatGate = vi.fn<(path: string) => Promise<void> | undefined>(() => undefined);
const lstatCalls = vi.fn<(path: string) => void>();
const eaccesOpen = vi.fn<() => string>(() => "");
const eaccesMkdir = vi.fn<() => boolean>(() => false);

export const fsMock = {
  setEaccesOpen: (pathEnds: string): void => {
    eaccesOpen.mockReturnValue(pathEnds);
  },
  setEaccesMkdir: (value: boolean): void => {
    eaccesMkdir.mockReturnValue(value);
  },
  setDelayOpen: (value: DelayOpen): void => {
    delayOpen.mockReturnValue(value);
  },
  clearDelayOpen: (): void => {
    delayOpen.mockReturnValue(undefined);
  },
  setFoldTargets: (value: boolean): void => {
    foldTargets.mockReturnValue(value);
  },
  clearClaimed: (): void => {
    claimed.mockClear();
  },
  setFifoSwap: (value: FifoSwap): void => {
    fifoSwap.mockReturnValue(value);
  },
  clearFifoSwap: (): void => {
    fifoSwap.mockReturnValue(undefined);
  },
  clearOpenFlags: (): void => {
    openFlags.mockClear();
  },
  recordedOpenFlags: (): readonly number[] => openFlags.mock.calls.map(([flags]) => flags),
  setAfterOpen: (value: (path: string) => void): void => {
    afterOpen.mockImplementation(value);
  },
  clearAfterOpen: (): void => {
    afterOpen.mockImplementation(() => undefined);
  },
  setLstatGate: (value: (path: string) => Promise<void>): void => {
    lstatGate.mockImplementation(value);
  },
  clearLstatGate: (): void => {
    lstatGate.mockImplementation(() => undefined);
  },
  clearLstatCalls: (): void => {
    lstatCalls.mockClear();
  },
  lstatCallCount: (): number => lstatCalls.mock.calls.length,
  clearAll: (): void => {
    delayOpen.mockReturnValue(undefined);
    foldTargets.mockReturnValue(false);
    claimed.mockClear();
    fifoSwap.mockReturnValue(undefined);
    afterOpen.mockImplementation(() => undefined);
    lstatGate.mockImplementation(() => undefined);
    eaccesOpen.mockReturnValue("");
    eaccesMkdir.mockReturnValue(false);
  },
};

const swapFifo = async (path: OpenPath, flags: OpenFlags, mod: NodeFsPromises): Promise<void> => {
  const swap = fifoSwap(String(path));
  if (swap?.target !== String(path)) return;
  fifoSwap.mockReturnValue(undefined);
  openFlags(Number(flags));
  await mod.rm(path);
  const { execFileSync } = await import("node:child_process");
  execFileSync(swap.mkfifo, [String(path)]);
  // Fail fast instead of letting a missing O_NONBLOCK park a pool
  // thread on the real writerless-FIFO open below.
  if ((Number(flags) & mod.constants.O_NONBLOCK) === 0) {
    throw new Error("test guard: FIFO open requires O_NONBLOCK");
  }
};

const claimFolded = (path: OpenPath, flags: OpenFlags, mod: NodeFsPromises): void => {
  if (!foldTargets() || (Number(flags) & mod.constants.O_EXCL) === 0) return;
  const key = String(path).normalize("NFC").toLowerCase();
  if (claimed.mock.calls.some(([seen]) => seen === key)) {
    throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
  }
  claimed(key);
};

const delayBeforeOpen = async (path: OpenPath): Promise<void> => {
  const delay = delayOpen(String(path));
  if (delay?.path === String(path)) {
    await new Promise((resolve) => setTimeout(resolve, delay.ms));
  }
};

interface MkdirArgs {
  readonly mod: NodeFsPromises;
  readonly path: Parameters<NodeFsPromises["mkdir"]>[0];
  readonly options?: Parameters<NodeFsPromises["mkdir"]>[1];
}

interface OpenArgs {
  readonly mod: NodeFsPromises;
  readonly path: OpenPath;
  readonly flags: OpenFlags;
  readonly mode?: Parameters<NodeFsPromises["open"]>[2];
}

const mkdirMock = async ({ mod, path, options }: MkdirArgs) => {
  if (eaccesMkdir()) throw eacces(String(path));
  return mod.mkdir(path, options);
};

const openMock = async ({ mod, path, flags, mode }: OpenArgs) => {
  const ends = eaccesOpen();
  if (ends !== "" && String(path).endsWith(ends)) throw eacces(String(path));
  await swapFifo(path, flags, mod);
  await delayBeforeOpen(path);
  claimFolded(path, flags, mod);
  const handle = await mod.open(path, flags, mode);
  afterOpen(String(path));
  return handle;
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<NodeFsPromises>();
  return {
    ...mod,
    mkdir: (path: Parameters<typeof mod.mkdir>[0], options?: Parameters<typeof mod.mkdir>[1]) =>
      mkdirMock({ mod, path, options }),
    lstat: async (path: Parameters<typeof mod.lstat>[0]) => {
      lstatCalls(String(path));
      await lstatGate(String(path));
      return mod.lstat(path);
    },
    open: (path: OpenPath, flags: OpenFlags, mode?: Parameters<NodeFsPromises["open"]>[2]) =>
      openMock({ mod, path, flags, mode }),
  };
};
