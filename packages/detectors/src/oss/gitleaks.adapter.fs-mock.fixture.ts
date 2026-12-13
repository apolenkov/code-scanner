// node:fs seam for failure injection: delegates everything to the real
// module; flags force a corp-TOML write failure (typed staging error)
// and an rmSync failure (cleanup must not mask the primary result);
// `grownSize` makes fstat under-report a file of that size (it "grew" after
// fstat), `readRequested` sums the lengths asked of source-file reads and
// `collideLeaf` makes opening that staging leaf fail with EEXIST (both are
// node:fs/promises seams below).
export const fsMock = {
  configWriteFail: false,
  rmFail: false,
  grownSize: -1,
  readRequested: 0,
  collideLeaf: "",
};

export const mockNodeFs = async (importOriginal: <T>() => Promise<T>) => {
  const mod = await importOriginal<typeof import("node:fs")>();
  return {
    ...mod,
    writeFileSync: (
      path: Parameters<typeof mod.writeFileSync>[0],
      data: Parameters<typeof mod.writeFileSync>[1],
      options?: Parameters<typeof mod.writeFileSync>[2],
    ) => {
      if (
        fsMock.configWriteFail &&
        String(path).endsWith("corp-gitleaks.toml")
      ) {
        throw new Error("config write failed");
      }
      mod.writeFileSync(path, data, options);
    },
    rmSync: (
      path: Parameters<typeof mod.rmSync>[0],
      options?: Parameters<typeof mod.rmSync>[1],
    ) => {
      if (fsMock.rmFail) {
        throw new Error("rm failed");
      }
      mod.rmSync(path, options);
    },
  };
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...mod,
    open: async (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => {
      // A staging leaf that already exists — what a case/NFC-colliding
      // tracked twin produces on a case-insensitive volume.
      if (
        fsMock.collideLeaf !== "" &&
        String(path).endsWith(`/repo/${fsMock.collideLeaf}`)
      ) {
        throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
      }
      const handle = await mod.open(path, flags, mode);
      return new Proxy(handle, {
        get: (target, key) => {
          if (key === "stat") {
            return async () => {
              const stat = await target.stat();
              return stat.size === fsMock.grownSize
                ? new Proxy(stat, {
                    get: (statTarget, statKey) =>
                      statKey === "size"
                        ? 0
                        : (Reflect.get(
                            statTarget,
                            statKey,
                            statTarget,
                          ) as unknown),
                  })
                : stat;
            };
          }
          if (key === "read") {
            return (
              buffer: Buffer,
              offset: number,
              length: number,
              position: number | null,
            ) => {
              fsMock.readRequested += length;
              return target.read(buffer, offset, length, position);
            };
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === "function"
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value;
        },
      });
    },
  };
};
