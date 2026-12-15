import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { sha256Hex } from "../../domain/sha256.js";
import { entry, MAX_FILE_BYTES, mkfifo, withTempRepo } from "./file-source.adapter.fixture.js";
import type { FileSourceDeps } from "./file-source.adapter.js";
import { readFileItem } from "./file-source.adapter.js";

const ROOT_DIR = "/repo";

const READ_OPTS = { maxFileBytes: MAX_FILE_BYTES, rootDir: ROOT_DIR };

interface FakeStatOptions {
  readonly size: number;
  readonly isFile?: boolean;
}

/** Stat-shaped fake covering every component role: non-leaf entries are
 * checked as directories, the leaf as a regular file — one object that
 * answers both honestly keeps the walk observable. */
const componentStat = ({
  size,
  isFile = true,
}: FakeStatOptions): {
  readonly size: number;
  readonly dev: number;
  readonly ino: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
} => ({
  size,
  dev: 11,
  ino: 22,
  isFile: () => isFile,
  isDirectory: () => true,
  isSymbolicLink: () => false,
});

interface RootedFakes {
  readonly deps: FileSourceDeps;
  readonly lstatSpy: ReturnType<typeof vi.fn>;
  readonly handleReadSpy: ReturnType<typeof vi.fn>;
  readonly openSpy: ReturnType<typeof vi.fn>;
}

/** Serves `content` through handle.read the way a real descriptor does. */
const readerOf = (content: Buffer) => {
  const read = vi.fn<
    (
      ...args: readonly [buffer: Buffer, offset: number, length: number, position: number | null]
    ) => Promise<{ readonly bytesRead: number }>
  >(() => Promise.resolve({ bytesRead: 0 }));
  read.mockImplementationOnce((buffer: Buffer, offset: number, length: number) => {
    const bytesRead = content.copy(buffer, offset, 0, Math.min(length, content.length));
    return Promise.resolve({ bytesRead });
  });
  return read;
};

/** Rooted read fakes: per-component lstat over identity realpath, then a
 * single open handle that stats and reads the pinned object. */
const rootedDeps = (size: number, content: Buffer): RootedFakes => {
  const stat = componentStat({ size });
  const lstatSpy = vi.fn().mockResolvedValue(stat);
  const handleReadSpy = readerOf(content);
  const openSpy = vi.fn().mockResolvedValue({
    stat: () => Promise.resolve(stat),
    read: handleReadSpy,
    close: () => Promise.resolve(),
  });
  return {
    deps: {
      lstat: lstatSpy,
      realpath: (path: string) => Promise.resolve(path),
      open: openSpy,
    },
    lstatSpy,
    handleReadSpy,
    openSpy,
  };
};

describe("readFileItem", () => {
  it("reads a regular UTF-8 file into a FileItem with content sha256", async () => {
    const content = Buffer.from("const a = 1;\n", "utf8");
    const { deps: d } = rootedDeps(content.length, content);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.item.path).toBe("src/a.ts");
    expect(result.item.absPath).toBe("/repo/src/a.ts");
    expect(result.item.text).toBe("const a = 1;\n");
    expect(result.item.sizeBytes).toBe(content.byteLength);
    expect(result.item.sha256).toBe(sha256Hex("const a = 1;\n"));
  });
  it("lstats every path component inside rootDir before opening", async () => {
    const content = Buffer.from("x", "utf8");
    const { deps: d, lstatSpy } = rootedDeps(content.length, content);
    const result = await readFileItem(
      entry({ path: "a/b/c.ts", absPath: "/repo/a/b/c.ts" }),
      READ_OPTS,
      d,
    );
    expect(result.ok).toBe(true);
    expect(lstatSpy).toHaveBeenCalledWith(resolve(ROOT_DIR, "a"));
    expect(lstatSpy).toHaveBeenCalledWith(resolve(ROOT_DIR, "a/b"));
    expect(lstatSpy).toHaveBeenCalledWith(resolve(ROOT_DIR, "a/b/c.ts"));
  });
});

describe("readFileItem (part 2)", () => {
  it("skips symlink entries (mode 120000) without touching fs", async () => {
    const { deps: d, lstatSpy, openSpy } = rootedDeps(10, Buffer.from("x"));
    const result = await readFileItem(entry({ mode: 0o12_0000 }), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "symlink" });
    expect(lstatSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
  it("skips gitlink entries (mode 160000) without touching fs", async () => {
    const { deps: d, lstatSpy, openSpy } = rootedDeps(10, Buffer.from("x"));
    const result = await readFileItem(entry({ mode: 0o16_0000 }), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "submodule" });
    expect(lstatSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
  });
  it("skips oversized files by stat size without reading content", async () => {
    const { deps: d, handleReadSpy } = rootedDeps(MAX_FILE_BYTES + 1, Buffer.alloc(0));
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "size" });
    expect(handleReadSpy).not.toHaveBeenCalled();
  });
  it("skips when the content grew past the limit between stat and read", async () => {
    const big = Buffer.alloc(MAX_FILE_BYTES + 1, 0x61);
    const { deps: d } = rootedDeps(10, big);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "size" });
  });
});

describe("readFileItem (part 3)", () => {
  it("reads at most maxFileBytes + 1 bytes when the file outgrows the limit", async () => {
    const endless = Buffer.alloc(MAX_FILE_BYTES * 3, 0x61);
    const { deps: d, handleReadSpy } = rootedDeps(10, endless);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "size" });
    const requested = handleReadSpy.mock.calls.reduce((sum, call) => sum + (call[2] as number), 0);
    expect(requested).toBe(MAX_FILE_BYTES + 1);
  });
  it("accepts a file exactly at the limit", async () => {
    const exact = Buffer.alloc(MAX_FILE_BYTES, 0x61);
    const { deps: d } = rootedDeps(MAX_FILE_BYTES, exact);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result.ok).toBe(true);
  });
  it("skips binary content", async () => {
    const content = Buffer.concat([Buffer.from("abc"), Buffer.from([0]), Buffer.from("def")]);
    const { deps: d } = rootedDeps(content.length, content);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "binary" });
  });
  it("skips undecodable content", async () => {
    const content = Buffer.from([0x41, 0x98, 0x42]);
    const { deps: d } = rootedDeps(content.length, content);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "encoding" });
  });
});

describe("readFileItem (part 4)", () => {
  it("decodes cp1251 content and hashes the decoded text", async () => {
    const content = Buffer.from([0xc8, 0xe2, 0xe0, 0xed, 0xee, 0xe2]); // "Ivanov" in cp1251
    const { deps: d } = rootedDeps(content.length, content);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.item.text).toBe("Иванов");
    expect(result.item.sha256).toBe(sha256Hex("Иванов"));
  });
  it("returns a typed error when stat fails", async () => {
    const lstatSpy = vi.fn().mockRejectedValue(new Error("EACCES: permission denied"));
    const result = await readFileItem(entry(), READ_OPTS, {
      lstat: lstatSpy,
      realpath: (path: string) => Promise.resolve(path),
      open: vi.fn(),
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "file-stat-failed" },
    });
  });
});

describe("readFileItem (part 5)", () => {
  it("skips a tracked path absent on disk (ENOENT → missing, not error)", async () => {
    const enoent = Object.assign(new Error("ENOENT: no such file"), {
      code: "ENOENT",
    });
    const lstatSpy = vi.fn().mockRejectedValue(enoent);
    const result = await readFileItem(entry(), READ_OPTS, {
      lstat: lstatSpy,
      realpath: (path: string) => Promise.resolve(path),
      open: vi.fn(),
    });
    expect(result).toEqual({ ok: false, reason: "missing" });
  });
  it("skips when the file is deleted between lstat and open", async () => {
    const stat = componentStat({ size: 5 });
    const lstatSpy = vi.fn().mockResolvedValue(stat);
    const openSpy = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }));
    const result = await readFileItem(entry(), READ_OPTS, {
      lstat: lstatSpy,
      realpath: (path: string) => Promise.resolve(path),
      open: openSpy,
    });
    expect(result).toEqual({ ok: false, reason: "missing" });
  });
});

describe("readFileItem (part 6)", () => {
  it("returns a typed error when read fails", async () => {
    const stat = componentStat({ size: 5 });
    const close = vi.fn().mockResolvedValue(undefined);
    const result = await readFileItem(entry(), READ_OPTS, {
      lstat: vi.fn().mockResolvedValue(stat),
      realpath: (path: string) => Promise.resolve(path),
      open: vi.fn().mockResolvedValue({
        stat: () => Promise.resolve(stat),
        read: () => Promise.reject(new Error("EACCES: denied")),
        close,
      }),
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "file-read-failed" },
    });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("readFileItem (part 7)", () => {
  it("skips a tracked path whose disk entry is not a regular file", async () => {
    // hostile swap: the index says 100644, on disk an outward symlink.
    const dirStat = componentStat({ size: 5, isFile: false });
    const openSpy = vi.fn();
    const result = await readFileItem(entry(), READ_OPTS, {
      lstat: vi.fn().mockResolvedValue(dirStat),
      realpath: (path: string) => Promise.resolve(path),
      open: openSpy,
    });
    expect(result).toEqual({ ok: false, reason: "symlink" });
    expect(openSpy).not.toHaveBeenCalled();
  });
  it("rejects a tracked file beneath a stable parent symlink to outside the repository", async () => {
    await withTempRepo(async (repoDir, outsideDir) => {
      await mkdir(join(outsideDir, "nested"));
      await writeFile(join(outsideDir, "nested", "safe.txt"), "outside-data");
      await symlink(join(outsideDir, "nested"), join(repoDir, "nested"), "dir");

      const result = await readFileItem(
        entry({
          path: "nested/safe.txt",
          absPath: join(repoDir, "nested", "safe.txt"),
        }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
      );

      expect(result).toEqual({ ok: false, reason: "symlink" });
    });
  });
});

describe("readFileItem (part 8)", () => {
  it("rejects a tracked file beneath a symlink parent pointing inside the repository", async () => {
    await withTempRepo(async (repoDir) => {
      await mkdir(join(repoDir, "inside"));
      await writeFile(join(repoDir, "inside", "safe.txt"), "inside-data");
      // Canonical containment alone cannot see this: the resolved path
      // stays inside rootDir. Only the per-component lstat walk rejects it.
      await symlink(join(repoDir, "inside"), join(repoDir, "linked"), "dir");

      const result = await readFileItem(
        entry({
          path: "linked/safe.txt",
          absPath: join(repoDir, "linked", "safe.txt"),
        }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
      );

      expect(result).toEqual({ ok: false, reason: "symlink" });
    });
  });
});

describe("readFileItem (part 9)", () => {
  it("skips a tracked path that is a directory or a FIFO on disk", async () => {
    await withTempRepo(async (repoDir) => {
      await mkdir(join(repoDir, "as-dir"));
      const fifoPath = join(repoDir, "pipe");
      mkfifo(fifoPath);

      await Promise.all(
        ["as-dir", "pipe"].map(async (path) => {
          const result = await readFileItem(entry({ path, absPath: join(repoDir, path) }), {
            maxFileBytes: MAX_FILE_BYTES,
            rootDir: repoDir,
          });
          expect(result).toEqual({ ok: false, reason: "symlink" });
        }),
      );
    });
  });
});
