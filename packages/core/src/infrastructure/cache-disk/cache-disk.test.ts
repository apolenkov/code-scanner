import { existsSync, mkdtempSync, rmSync } from "node:fs";
import type * as nodeFsPromises from "node:fs/promises";
import { chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ensureCacheDir, warnOnce } from "./cache-disk.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof nodeFsPromises>();
  return { ...real, chmod: vi.fn(real.chmod) };
});

const realChmod = (await vi.importActual<typeof nodeFsPromises>("node:fs/promises")).chmod;

afterEach(() => {
  vi.mocked(chmod).mockImplementation(realChmod);
});

const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

const cacheDir = (): string => {
  const root = mkdtempSync(join(tmpdir(), "codescan-cache-disk-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  return join(root, "cache");
};

const keepsFlushingTest = (): void => {
  it.each(["EPERM", "EACCES"])(
    "keeps flushing when chmod of a foreign directory fails with %s",
    async (code) => {
      const dir = cacheDir();
      vi.mocked(chmod).mockRejectedValueOnce(errno(code));

      await expect(ensureCacheDir(dir)).resolves.toBeUndefined();

      expect(existsSync(join(dir, ".gitignore"))).toBe(true);
    },
  );
};

const reportsChmodFailureTest = (): void => {
  it.each(["EPERM", "EACCES"])("tells the operator when chmod fails with %s", async (code) => {
    const dir = cacheDir();
    const warn = vi.fn();
    vi.mocked(chmod).mockRejectedValueOnce(errno(code));

    await ensureCacheDir(dir, warn);

    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(dir));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(code));
  });
};

const quietTest = (): void => {
  it("stays quiet when chmod succeeds", async () => {
    const warn = vi.fn();

    await ensureCacheDir(cacheDir(), warn);

    expect(warn).not.toHaveBeenCalled();
  });
};

const unrelatedFailureTest = (): void => {
  it("still surfaces an unrelated chmod failure", async () => {
    vi.mocked(chmod).mockRejectedValueOnce(errno("EIO"));

    await expect(ensureCacheDir(cacheDir())).rejects.toMatchObject({
      code: "EIO",
    });
  });
};

describe("ensureCacheDir", () => {
  keepsFlushingTest();
  reportsChmodFailureTest();
  quietTest();
  unrelatedFailureTest();
});

describe("warnOnce", () => {
  it("forwards a repeated notice only once", () => {
    const sink = vi.fn();
    const warn = warnOnce(sink);

    warn?.("same");
    warn?.("same");
    warn?.("other");

    expect(sink.mock.calls).toEqual([["same"], ["other"]]);
  });

  it("passes an absent sink through", () => {
    expect(warnOnce(undefined)).toBeUndefined();
  });
});
