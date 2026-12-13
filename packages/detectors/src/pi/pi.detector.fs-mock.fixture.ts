// fs/promises seam for failure injection: delegates everything to the
// real module; `mkdtemp` is only counted (pre-abort must not even create
// the profile dir) and `rm` can be forced to fail (cleanup must not
// mask the primary result).
export const fsPromisesMock = {
  mkdtempCalls: 0,
  rmFail: false,
  rmTargets: [] as string[],
  realRm: undefined as
    | undefined
    | ((path: string, options?: { recursive?: boolean }) => Promise<void>),
};

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  fsPromisesMock.realRm = (path, options) =>
    mod.rm(path, { ...options, force: true });
  return {
    ...mod,
    mkdtemp: (prefix: Parameters<typeof mod.mkdtemp>[0]) => {
      fsPromisesMock.mkdtempCalls += 1;
      return mod.mkdtemp(prefix);
    },
    rm: (
      path: Parameters<typeof mod.rm>[0],
      options?: Parameters<typeof mod.rm>[1],
    ) => {
      fsPromisesMock.rmTargets.push(String(path));
      return fsPromisesMock.rmFail
        ? Promise.reject(new Error("rm failed"))
        : mod.rm(path, options);
    },
  };
};
