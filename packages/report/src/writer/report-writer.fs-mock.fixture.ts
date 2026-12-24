// Provides mockable writeFile/rename wrappers for report-writer tests.
import type * as nodeFsPromises from "node:fs/promises";

import { vi } from "vitest";

// writeFile/rename stay real by default — individual atomicity tests arm a
// failing implementation to force a writeReport failure deterministically
// (tmp paths are unpredictable, so a real planted collision cannot be
// staged without intercepting the call).
type FsPromises = typeof nodeFsPromises;

export const mockNodeFsPromises = async (
  importOriginal: <T>() => Promise<T>,
): Promise<FsPromises> => {
  const real = await importOriginal<FsPromises>();
  return {
    ...real,
    writeFile: vi.fn(real.writeFile),
    rename: vi.fn(real.rename),
  };
};
