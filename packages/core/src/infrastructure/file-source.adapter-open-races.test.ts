import { O_NOFOLLOW, O_NONBLOCK } from "node:constants";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

import {
  entry,
  MAX_FILE_BYTES,
  mkfifo,
  withTempRepo,
} from "./file-source.adapter.fixture.js";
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
