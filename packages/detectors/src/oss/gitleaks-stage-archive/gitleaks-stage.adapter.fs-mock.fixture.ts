// node:fs/promises seam: everything delegates to the real module.
// `fifoSwap`: `open` on its target first replaces the verified leaf with a
// writerless FIFO, then performs the real open — the exact lstat→open
// window where a blocking O_RDONLY would never return. `afterOpen` runs
// right after a real open resolves (the pathname-replacement window);
// `lstatCalls` counts every lstat the staging pass makes. `delayOpen` holds
// the open of one path back; `foldTargets` makes O_EXCL creation treat
// names that differ only by case/NFC as one leaf, as a case-insensitive
// volume does, on any host filesystem.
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

const delayOpen = vi.fn<(path: string) => DelayOpen | undefined>(() => undefined);
const foldTargets = vi.fn<() => boolean>(() => false);
const claimed = vi.fn<(key: string) => void>();
const fifoSwap = vi.fn<(path: string) => FifoSwap | undefined>(() => undefined);
const openFlags = vi.fn<(flags: number) => void>();
const afterOpen = vi.fn<(path: string) => void>(() => undefined);
const lstatGate = vi.fn<(path: string) => Promise<void> | undefined>(() => undefined);
const lstatCalls = vi.fn<(path: string) => void>();

export const fsMock = {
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

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
): Promise<Record<string, unknown>> => {
  const mod = await importOriginal<NodeFsPromises>();
  return {
    ...mod,
    lstat: async (path: Parameters<typeof mod.lstat>[0]) => {
      lstatCalls(String(path));
      await lstatGate(String(path));
      return mod.lstat(path);
    },
    open: async (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => {
      await swapFifo(path, flags, mod);
      await delayBeforeOpen(path);
      claimFolded(path, flags, mod);
      const handle = await mod.open(path, flags, mode);
      afterOpen(String(path));
      return handle;
    },
  };
};
