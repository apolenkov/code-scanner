import { vi } from "vitest";

// writeFile/rename stay real by default — individual atomicity tests arm a
// failing implementation to force a writeReport failure deterministically
// (tmp paths are unpredictable, so a real planted collision cannot be
// staged without intercepting the call).
export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    writeFile: vi.fn(real.writeFile),
    rename: vi.fn(real.rename),
  };
};
