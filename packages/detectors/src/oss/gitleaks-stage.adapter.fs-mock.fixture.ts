// node:fs/promises seam: everything delegates to the real module.
// `fifoSwap`: `open` on its target first replaces the verified leaf with a
// writerless FIFO, then performs the real open — the exact lstat→open
// window where a blocking O_RDONLY would never return. `afterOpen` runs
// right after a real open resolves (the pathname-replacement window);
// `lstatCalls` counts every lstat the staging pass makes. `delayOpen` holds
// the open of one path back; `foldTargets` makes O_EXCL creation treat
// names that differ only by case/NFC as one leaf, as a case-insensitive
// volume does, on any host filesystem.
export const fsMock = {
  delayOpen: undefined as
    { readonly path: string; readonly ms: number } | undefined,
  foldTargets: false,
  claimed: new Set<string>(),
  fifoSwap: undefined as
    { readonly target: string; readonly mkfifo: string } | undefined,
  openFlags: [] as number[],
  afterOpen: undefined as ((path: string) => void) | undefined,
  /** Holds one lstat back until the returned promise settles. */
  lstatGate: undefined as ((path: string) => Promise<void>) | undefined,
  lstatCalls: 0,
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  const { execFileSync: execSync } = await import("node:child_process");
  return {
    ...mod,
    lstat: async (path: Parameters<typeof mod.lstat>[0]) => {
      fsMock.lstatCalls += 1;
      await fsMock.lstatGate?.(String(path));
      return mod.lstat(path);
    },
    open: async (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => {
      const swap = fsMock.fifoSwap;
      if (String(path) === swap?.target) {
        fsMock.fifoSwap = undefined;
        fsMock.openFlags.push(Number(flags));
        await mod.rm(path);
        execSync(swap.mkfifo, [String(path)]);
        // Fail fast instead of letting a missing O_NONBLOCK park a pool
        // thread on the real writerless-FIFO open below.
        if ((Number(flags) & mod.constants.O_NONBLOCK) === 0) {
          throw new Error("test guard: FIFO open requires O_NONBLOCK");
        }
      }
      if (String(path) === fsMock.delayOpen?.path) {
        await new Promise((resolve) =>
          setTimeout(resolve, fsMock.delayOpen?.ms),
        );
      }
      if (fsMock.foldTargets && (Number(flags) & mod.constants.O_EXCL) !== 0) {
        const key = String(path).normalize("NFC").toLowerCase();
        if (fsMock.claimed.has(key)) {
          throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
        }
        fsMock.claimed.add(key);
      }
      const handle = await mod.open(path, flags, mode);
      fsMock.afterOpen?.(String(path));
      return handle;
    },
  };
};
