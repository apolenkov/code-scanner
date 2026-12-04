import { execFileSync } from "node:child_process";
import { O_NOFOLLOW, O_NONBLOCK } from "node:constants";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  lstat as nodeLstat,
  mkdir,
  mkdtemp,
  open as openFile,
  realpath as nodeRealpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { sha256Hex } from "../domain/sha256.js";
import type { FileSourceDeps } from "./file-source.adapter.js";
import { readFileItem } from "./file-source.adapter.js";
import type { DiscoveredEntry } from "./git-discovery.adapter.js";

const MAX_FILE_BYTES = 1024;
const ROOT_DIR = "/repo";

const entry = (overrides: Partial<DiscoveredEntry> = {}): DiscoveredEntry => ({
  path: "src/a.ts",
  absPath: "/repo/src/a.ts",
  mode: 0o10_0644,
  ...overrides,
});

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
  let position = 0;
  return vi.fn((buffer: Buffer, offset: number, length: number) => {
    const bytesRead = content.copy(buffer, offset, position, position + length);
    position += bytesRead;
    return Promise.resolve({ bytesRead });
  });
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

const withTempRepo = async (
  run: (repoDir: string, outsideDir: string) => Promise<void>,
): Promise<void> => {
  const parentDir = await mkdtemp(join(tmpdir(), "code-scanner-file-source-"));
  const repoDir = join(parentDir, "repo");
  const outsideDir = join(parentDir, "outside");
  await mkdir(repoDir);
  await mkdir(outsideDir);
  try {
    await run(repoDir, outsideDir);
  } finally {
    await rm(parentDir, { recursive: true, force: true });
  }
};

/** Real-fs deps — the production nodeDeps shape, spelled out so the
 * opened handle is observable. */
const nodeDeps = (onOpen?: (path: string, flags: number) => void) => ({
  lstat: (path: string) => nodeLstat(path),
  realpath: (path: string) => nodeRealpath(path),
  open: async (path: string, flags: number) => {
    onOpen?.(path, flags);
    const handle = await openFile(path, flags);
    return {
      stat: () => handle.stat(),
      read: (
        buffer: Buffer,
        offset: number,
        length: number,
        position: number | null,
      ) => handle.read(buffer, offset, length, position),
      close: () => handle.close(),
    };
  },
});

const caseInsensitiveTmpFs = (() => {
  const root = mkdtempSync(join(tmpdir(), "corp-case-probe-"));
  const mixed = join(root, "CaseProbe");
  try {
    writeFileSync(mixed, "probe");
    return existsSync(join(root, "caseprobe"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
})();

/** mkfifo(1) for FIFO substitution cases — resolved from PATH plus the
 * usual system locations; supported POSIX hosts always ship it. */
const MKFIFO = [
  ...(process.env.PATH?.split(delimiter) ?? []),
  "/usr/bin",
  "/bin",
]
  .map((directory) => join(directory, "mkfifo"))
  .find((candidate) => {
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

const mkfifo = (path: string): void => {
  if (MKFIFO === undefined) {
    throw new Error("mkfifo must be available on supported POSIX hosts");
  }
  execFileSync(MKFIFO, [path]);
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
    const { deps: d, handleReadSpy } = rootedDeps(
      MAX_FILE_BYTES + 1,
      Buffer.alloc(0),
    );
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

  it("reads at most maxFileBytes + 1 bytes when the file outgrows the limit", async () => {
    const endless = Buffer.alloc(MAX_FILE_BYTES * 3, 0x61);
    const { deps: d, handleReadSpy } = rootedDeps(10, endless);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result).toEqual({ ok: false, reason: "size" });
    const requested = handleReadSpy.mock.calls.reduce(
      (sum, call) => sum + (call[2] as number),
      0,
    );
    expect(requested).toBe(MAX_FILE_BYTES + 1);
  });

  it("accepts a file exactly at the limit", async () => {
    const exact = Buffer.alloc(MAX_FILE_BYTES, 0x61);
    const { deps: d } = rootedDeps(MAX_FILE_BYTES, exact);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result.ok).toBe(true);
  });

  it("skips binary content", async () => {
    const content = Buffer.concat([
      Buffer.from("abc"),
      Buffer.from([0]),
      Buffer.from("def"),
    ]);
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

  it("decodes cp1251 content and hashes the decoded text", async () => {
    const content = Buffer.from([0xc8, 0xe2, 0xe0, 0xed, 0xee, 0xe2]); // "Иванов" in cp1251
    const { deps: d } = rootedDeps(content.length, content);
    const result = await readFileItem(entry(), READ_OPTS, d);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.item.text).toBe("Иванов");
    expect(result.item.sha256).toBe(sha256Hex("Иванов"));
  });

  it("returns a typed error when stat fails", async () => {
    const lstatSpy = vi
      .fn()
      .mockRejectedValue(new Error("EACCES: permission denied"));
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
      .mockRejectedValue(
        Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }),
      );
    const result = await readFileItem(entry(), READ_OPTS, {
      lstat: lstatSpy,
      realpath: (path: string) => Promise.resolve(path),
      open: openSpy,
    });
    expect(result).toEqual({ ok: false, reason: "missing" });
  });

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

  it("skips a tracked path that is a directory or a FIFO on disk", async () => {
    await withTempRepo(async (repoDir) => {
      await mkdir(join(repoDir, "as-dir"));
      const fifoPath = join(repoDir, "pipe");
      mkfifo(fifoPath);

      for (const path of ["as-dir", "pipe"]) {
        const result = await readFileItem(
          entry({ path, absPath: join(repoDir, path) }),
          { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        );
        expect(result).toEqual({ ok: false, reason: "symlink" });
      }
    });
  });

  it.skipIf(!caseInsensitiveTmpFs)(
    "reads a tracked path whose disk casing differs on a case-insensitive volume",
    async () => {
      await withTempRepo(async (repoDir) => {
        mkdirSync(join(repoDir, "src"));
        writeFileSync(join(repoDir, "src", "CaseProbe.ts"), "case data\n");

        const result = await readFileItem(
          entry({
            path: "src/caseprobe.ts",
            absPath: join(repoDir, "src", "caseprobe.ts"),
          }),
          { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        );

        expect(result).toMatchObject({
          ok: true,
          item: { text: "case data\n" },
        });
      });
    },
  );

  it("reads a regular nested file through one opened handle and closes it", async () => {
    await withTempRepo(async (repoDir) => {
      const filePath = join(repoDir, "nested", "safe.txt");
      await mkdir(join(repoDir, "nested"));
      await writeFile(filePath, "inside-data");
      const opened: { readonly close: ReturnType<typeof vi.fn> }[] = [];
      const deps = nodeDeps();
      const secureDeps: FileSourceDeps = {
        ...deps,
        open: async (path, flags) => {
          const handle = await deps.open(path, flags);
          const close = vi.fn(() => handle.close());
          opened.push({ close });
          return { ...handle, close };
        },
      };

      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        secureDeps,
      );

      expect(result).toMatchObject({ ok: true, item: { text: "inside-data" } });
      expect(opened).toHaveLength(1);
      expect(opened[0]?.close).toHaveBeenCalledOnce();
    });
  });

  it("rejects a leaf swapped to a symlink before no-follow open", async () => {
    await withTempRepo(async (repoDir, outsideDir) => {
      const filePath = join(repoDir, "nested", "safe.txt");
      const outsidePath = join(outsideDir, "safe.txt");
      await mkdir(join(repoDir, "nested"));
      await writeFile(filePath, "inside-data");
      await writeFile(outsidePath, "outside-data");
      const opens: number[] = [];
      const deps = nodeDeps();
      const secureDeps: FileSourceDeps = {
        ...deps,
        open: async (path, flags) => {
          opens.push(flags);
          await unlink(filePath);
          await symlink(outsidePath, filePath);
          return deps.open(path, flags);
        },
      };

      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        secureDeps,
      );

      expect(result).toEqual({ ok: false, reason: "symlink" });
      expect(opens).toEqual([expect.any(Number)]);
      expect((opens[0] ?? 0) & O_NOFOLLOW).not.toBe(0);
    });
  });

  it("skips a leaf swapped to a FIFO between validation and open without blocking", async () => {
    await withTempRepo(async (repoDir) => {
      const filePath = join(repoDir, "nested", "safe.txt");
      await mkdir(join(repoDir, "nested"));
      await writeFile(filePath, "inside-data");
      const opens: number[] = [];
      const deps = nodeDeps();
      const secureDeps: FileSourceDeps = {
        ...deps,
        open: async (path, flags) => {
          opens.push(flags);
          // Post-validation window: the component lstat + realpath already
          // ran on the regular leaf. A writerless FIFO blocks open(2) for
          // reading indefinitely — the secure open must not wait for one;
          // the fstat/inode gate still rejects the non-regular descriptor.
          await unlink(filePath);
          mkfifo(filePath);
          // Fail fast instead of letting a missing O_NONBLOCK leave a
          // blocked, uncancellable open(2) on the writerless FIFO.
          if ((flags & O_NONBLOCK) === 0) {
            throw Object.assign(
              new Error("test guard: FIFO open requires O_NONBLOCK"),
              { code: "ETESTGUARD" },
            );
          }
          return deps.open(path, flags);
        },
      };

      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        secureDeps,
      );

      expect(result).toEqual({ ok: false, reason: "symlink" });
      expect(opens).toEqual([expect.any(Number)]);
      expect((opens[0] ?? 0) & O_NOFOLLOW).not.toBe(0);
      expect((opens[0] ?? 0) & O_NONBLOCK).not.toBe(0);
    });
  });

  it("skips when a parent directory is swapped between realpath and open (inode mismatch)", async () => {
    await withTempRepo(async (repoDir, outsideDir) => {
      const filePath = join(repoDir, "nested", "safe.txt");
      await mkdir(join(repoDir, "nested"));
      await mkdir(join(outsideDir, "nested"));
      await writeFile(filePath, "inside-data");
      await writeFile(join(outsideDir, "nested", "safe.txt"), "outside-data");
      const deps = nodeDeps();
      const secureDeps: FileSourceDeps = {
        ...deps,
        open: async (path, flags) => {
          // Parent swap inside the realpath→open window: the path now
          // resolves through an outward symlink — O_NOFOLLOW only guards
          // the leaf, so the opened inode differs from the pinned one.
          await rm(join(repoDir, "nested"), { recursive: true, force: true });
          await symlink(
            join(outsideDir, "nested"),
            join(repoDir, "nested"),
            "dir",
          );
          return deps.open(path, flags);
        },
      };

      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        secureDeps,
      );

      expect(result).toEqual({ ok: false, reason: "missing" });
    });
  });

  it("checks the opened handle size and closes it without reading oversized content", async () => {
    await withTempRepo(async (repoDir) => {
      const filePath = join(repoDir, "large.txt");
      await writeFile(filePath, "12345");
      const reads: number[] = [];
      const closes: number[] = [];
      const deps = nodeDeps();
      const secureDeps: FileSourceDeps = {
        ...deps,
        open: async (path, flags) => {
          const handle = await deps.open(path, flags);
          return {
            stat: () => handle.stat(),
            read: async (
              buffer: Buffer,
              offset: number,
              length: number,
              position: number | null,
            ) => {
              reads.push(1);
              return handle.read(buffer, offset, length, position);
            },
            close: async () => {
              closes.push(1);
              await handle.close();
            },
          };
        },
      };

      const result = await readFileItem(
        entry({ path: "large.txt", absPath: filePath }),
        { maxFileBytes: 4, rootDir: repoDir },
        secureDeps,
      );

      expect(result).toEqual({ ok: false, reason: "size" });
      expect(reads).toEqual([]);
      expect(closes).toEqual([1]);
    });
  });
});
