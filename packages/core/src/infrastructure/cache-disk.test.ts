import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureCacheDir, warnOnce } from "./cache-disk.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, chmod: vi.fn(real.chmod) };
});

const realChmod = (
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")
).chmod;

const dirs: string[] = [];

afterEach(() => {
  vi.mocked(chmod).mockImplementation(realChmod);
  while (dirs.length > 0) rmSync(dirs.pop() ?? "", { recursive: true });
});

const errno = (code: string): NodeJS.ErrnoException =>
  Object.assign(new Error(code), { code });

const cacheDir = (): string => {
  const root = mkdtempSync(join(tmpdir(), "codescan-cache-disk-"));
  dirs.push(root);
  return join(root, "cache");
};

describe("ensureCacheDir", () => {
  it.each(["EPERM", "EACCES"])(
    "keeps flushing when chmod of a foreign directory fails with %s",
    async (code) => {
      const dir = cacheDir();
      vi.mocked(chmod).mockRejectedValueOnce(errno(code));

      await expect(ensureCacheDir(dir)).resolves.toBeUndefined();

      expect(existsSync(join(dir, ".gitignore"))).toBe(true);
    },
  );

  it.each(["EPERM", "EACCES"])(
    "tells the operator when chmod fails with %s",
    async (code) => {
      const dir = cacheDir();
      const warn = vi.fn();
      vi.mocked(chmod).mockRejectedValueOnce(errno(code));

      await ensureCacheDir(dir, warn);

      expect(warn).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(dir));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(code));
    },
  );

  it("stays quiet when chmod succeeds", async () => {
    const warn = vi.fn();

    await ensureCacheDir(cacheDir(), warn);

    expect(warn).not.toHaveBeenCalled();
  });

  it("still surfaces an unrelated chmod failure", async () => {
    vi.mocked(chmod).mockRejectedValueOnce(errno("EIO"));

    await expect(ensureCacheDir(cacheDir())).rejects.toMatchObject({
      code: "EIO",
    });
  });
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
