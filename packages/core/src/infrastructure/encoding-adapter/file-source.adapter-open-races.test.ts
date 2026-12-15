import { O_NOFOLLOW, O_NONBLOCK } from "node:constants";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
  lstat as nodeLstat,
  mkdir,
  open as openFile,
  realpath as nodeRealpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { entry, MAX_FILE_BYTES, mkfifo, withTempRepo } from "./file-source.adapter.fixture.js";
import type { FileSourceDeps } from "./file-source.adapter.js";
import { readFileItem } from "./file-source.adapter.js";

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
        ...args: readonly [buffer: Buffer, offset: number, length: number, position: number | null]
      ) => handle.read(...args),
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

interface SpyDeps {
  readonly deps: FileSourceDeps;
  readonly opens: ReturnType<typeof vi.fn>;
  readonly closes: ReturnType<typeof vi.fn>;
}

const prepareNestedFile = async (repoDir: string): Promise<string> => {
  const filePath = join(repoDir, "nested", "safe.txt");
  await mkdir(join(repoDir, "nested"));
  await writeFile(filePath, "inside-data");
  return filePath;
};

const closingSpyDeps = (): SpyDeps => {
  const opens = vi.fn();
  const closes = vi.fn();
  const deps = nodeDeps();
  const secureDeps: FileSourceDeps = {
    ...deps,
    open: async (path, flags) => {
      opens();
      const handle = await deps.open(path, flags);
      return {
        ...handle,
        close: async () => {
          await handle.close();
          closes();
        },
      };
    },
  };
  return { deps: secureDeps, opens, closes };
};

const swappingOpenDeps = (onOpen: (flags: number) => Promise<void>): SpyDeps => {
  const opens = vi.fn();
  const deps = nodeDeps();
  const secureDeps: FileSourceDeps = {
    ...deps,
    open: async (path, flags) => {
      opens(flags);
      await onOpen(flags);
      return deps.open(path, flags);
    },
  };
  return { deps: secureDeps, opens, closes: vi.fn() };
};

const readAndCloseSpyDeps = (): SpyDeps => {
  const reads = vi.fn();
  const closes = vi.fn();
  const deps = nodeDeps();
  const secureDeps: FileSourceDeps = {
    ...deps,
    open: async (path, flags) => {
      const handle = await deps.open(path, flags);
      return {
        stat: () => handle.stat(),
        read: (...args: readonly [Buffer, number, number, number | null]) => {
          reads();
          return handle.read(...args);
        },
        close: async () => {
          closes();
          await handle.close();
        },
      };
    },
  };
  return { deps: secureDeps, opens: reads, closes };
};

describe("readFileItem", () => {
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
});

describe("readFileItem (part 2)", () => {
  it("reads a regular nested file through one opened handle and closes it", async () => {
    await withTempRepo(async (repoDir) => {
      const filePath = await prepareNestedFile(repoDir);
      const { deps, opens, closes } = closingSpyDeps();
      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        deps,
      );
      expect(result).toMatchObject({ ok: true, item: { text: "inside-data" } });
      expect(opens).toHaveBeenCalledOnce();
      expect(closes).toHaveBeenCalledOnce();
    });
  });
});

describe("readFileItem (part 3)", () => {
  it("rejects a leaf swapped to a symlink before no-follow open", async () => {
    await withTempRepo(async (repoDir, outsideDir) => {
      const filePath = await prepareNestedFile(repoDir);
      const outsidePath = join(outsideDir, "safe.txt");
      await writeFile(outsidePath, "outside-data");
      const { deps, opens } = swappingOpenDeps(async () => {
        await unlink(filePath);
        await symlink(outsidePath, filePath);
      });
      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        deps,
      );
      expect(result).toEqual({ ok: false, reason: "symlink" });
      expect(opens).toHaveBeenCalledOnce();
      expect((opens.mock.calls[0]?.[0] ?? 0) & O_NOFOLLOW).not.toBe(0);
    });
  });
});

describe("readFileItem (part 4)", () => {
  it("skips a leaf swapped to a FIFO between validation and open without blocking", async () => {
    await withTempRepo(async (repoDir) => {
      const filePath = await prepareNestedFile(repoDir);
      const { deps, opens } = swappingOpenDeps(async (flags) => {
        // Post-validation window: the component lstat + realpath already
        // ran on the regular leaf. A writerless FIFO blocks open(2) for
        // reading indefinitely — the secure open must not wait for one;
        // the fstat/inode gate still rejects the non-regular descriptor.
        await unlink(filePath);
        mkfifo(filePath);
        if ((flags & O_NONBLOCK) === 0) {
          throw Object.assign(new Error("test guard: FIFO open requires O_NONBLOCK"), {
            code: "ETESTGUARD",
          });
        }
      });
      const result = await readFileItem(
        entry({ path: "nested/safe.txt", absPath: filePath }),
        { maxFileBytes: MAX_FILE_BYTES, rootDir: repoDir },
        deps,
      );
      expect(result).toEqual({ ok: false, reason: "symlink" });
      expect(opens).toHaveBeenCalledOnce();
      expect((opens.mock.calls[0]?.[0] ?? 0) & O_NOFOLLOW).not.toBe(0);
      expect((opens.mock.calls[0]?.[0] ?? 0) & O_NONBLOCK).not.toBe(0);
    });
  });
});

describe("readFileItem (part 5)", () => {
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
          await symlink(join(outsideDir, "nested"), join(repoDir, "nested"), "dir");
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
});

describe("readFileItem (part 6)", () => {
  it("checks the opened handle size and closes it without reading oversized content", async () => {
    await withTempRepo(async (repoDir) => {
      const filePath = join(repoDir, "large.txt");
      await writeFile(filePath, "12345");
      const { deps, opens: reads, closes } = readAndCloseSpyDeps();
      const result = await readFileItem(
        entry({ path: "large.txt", absPath: filePath }),
        { maxFileBytes: 4, rootDir: repoDir },
        deps,
      );
      expect(result).toEqual({ ok: false, reason: "size" });
      expect(reads).not.toHaveBeenCalled();
      expect(closes).toHaveBeenCalledOnce();
    });
  });
});
