import { execFileSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  caseInsensitiveTmpFs,
  makeRoot,
  MAX_FILE_BYTES,
  registerCleanup,
  writeBytes,
  writeFile,
} from "./gitleaks-stage.adapter.fixture.js";
import { fsMock } from "./gitleaks-stage.adapter.fs-mock.fixture.js";
import { stageTrackedGitleaksFiles } from "./gitleaks-stage.adapter.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./gitleaks-stage.adapter.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);
/** mkfifo(1) for FIFO cases — resolved from PATH; supported POSIX hosts
 * always ship it. */
const findMkfifo = (): string => {
  const mkfifoPath = process.env.PATH?.split(delimiter)
    .map((directory) => join(directory, "mkfifo"))
    .find((candidate) => {
      try {
        accessSync(candidate, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
  if (mkfifoPath === undefined) {
    throw new Error("mkfifo must be available on supported POSIX hosts");
  }
  return mkfifoPath;
};

registerCleanup();

const stageRequest = (
  ...[repoRoot, scanRoot, trackedPaths, maxFileBytes, signal]: [
    string,
    string,
    ReadonlySet<string>,
    number,
    AbortSignal?,
  ]
) => ({
  repoRoot,
  scanRoot,
  trackedPaths,
  maxFileBytes,
  ...(signal === undefined ? {} : { signal }),
});

const stage = (
  ...args: [string, string, ReadonlySet<string>, number, AbortSignal?]
): Promise<ReadonlySet<string>> =>
  stageTrackedGitleaksFiles(stageRequest(...args)).then((r) => r.staged);

const stageDetailed = (...args: [string, string, ReadonlySet<string>, number, AbortSignal?]) =>
  stageTrackedGitleaksFiles(stageRequest(...args));

const stagetrackedgitleaksfiles_t1 = (): void => {
  it("copies only listed regular files into a private staging tree", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "src/Tracked.ts", "tracked synthetic marker\n");
    writeFile(repo, "untracked.env", "untracked synthetic secret\n");

    const staged = await stage(repo, scanRoot, new Set(["src/Tracked.ts"]), MAX_FILE_BYTES);

    expect([...staged]).toEqual(["src/Tracked.ts"]);
    expect(readFileSync(join(scanRoot, "src/Tracked.ts"), "utf8")).toBe(
      "tracked synthetic marker\n",
    );
    expect(existsSync(join(scanRoot, "untracked.env"))).toBe(false);
    expect(statSync(join(scanRoot, "src/Tracked.ts")).mode & 0o777).toBe(0o600);
  });
};

const stagetrackedgitleaksfiles_t2 = (): void => {
  it("skips a path whose staging leaf already exists (case/NFC collision) without throwing", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "a.txt", "first\n");
    writeFile(repo, "b.txt", "second\n");
    // Simulates the case-insensitive twin already staged under this name.
    writeFileSync(join(scanRoot, "a.txt"), "twin\n");

    const result = await stageDetailed(repo, scanRoot, new Set(["a.txt", "b.txt"]), MAX_FILE_BYTES);

    expect([...result.staged]).toEqual(["b.txt"]);
    expect(result.collisions).toEqual(["a.txt"]);
    expect(readFileSync(join(scanRoot, "a.txt"), "utf8")).toBe("twin\n");
  });
};

const stagetrackedgitleaksfiles_t3 = (): void => {
  it.each([["docs/readme.md"], ["docs/sub/readme.md"]])(
    "a tracked directory whose name is already a staged file (Docs vs docs/) is a collision, not a stream failure: %s",
    async (nested) => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      writeFile(repo, nested, "synthetic\n");
      writeFile(repo, "b.txt", "second\n");
      // The case twin `Docs` (a file) is already staged under the same leaf.
      writeFileSync(join(scanRoot, "docs"), "twin file\n");

      const result = await stageDetailed(
        repo,
        scanRoot,
        new Set([nested, "b.txt"]),
        MAX_FILE_BYTES,
      );

      expect([...result.staged]).toEqual(["b.txt"]);
      expect(result.collisions).toEqual([nested]);
    },
  );
};

const stagetrackedgitleaksfiles_t4 = (): void => {
  it.skipIf(process.getuid?.() === 0)(
    "an EACCES while creating the staging directory still fails the stream, it is not a collision",
    async () => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      writeFile(repo, "d/x.txt", "synthetic\n");
      chmodSync(scanRoot, 0o500);
      try {
        await expect(
          stage(repo, scanRoot, new Set(["d/x.txt"]), MAX_FILE_BYTES),
        ).rejects.toMatchObject({ code: "EACCES" });
      } finally {
        chmodSync(scanRoot, 0o700);
      }
    },
  );
};

const setupSymlinkRepo = (repo: string, outside: string): void => {
  writeFile(repo, "src/tracked.ts", "tracked\n");
  writeFile(repo, "inside/secret.txt", "inside synthetic secret\n");
  writeFile(outside, "secret.txt", "outside synthetic secret\n");
  symlinkSync(join(outside, "secret.txt"), join(repo, "linked-file.txt"));
  symlinkSync(join(repo, "inside"), join(repo, "linked-inside"), "dir");
  symlinkSync(outside, join(repo, "linked-dir"), "dir");
};

const stagetrackedgitleaksfiles_t5 = (): void => {
  it("skips traversal paths and internal or external symlink parents", async () => {
    const repo = makeRoot();
    const outside = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    setupSymlinkRepo(repo, outside);

    const staged = await stage(
      repo,
      scanRoot,
      new Set([
        "src/tracked.ts",
        "linked-file.txt",
        "linked-inside/secret.txt",
        "linked-dir/secret.txt",
        "../secret.txt",
      ]),
      MAX_FILE_BYTES,
    );

    expect([...staged]).toEqual(["src/tracked.ts"]);
    expect(existsSync(join(scanRoot, "linked-file.txt"))).toBe(false);
    expect(existsSync(join(scanRoot, "linked-inside"))).toBe(false);
    expect(existsSync(join(scanRoot, "linked-dir"))).toBe(false);
    expect(existsSync(join(workspace, "secret.txt"))).toBe(false);
  });
};

const stagetrackedgitleaksfiles_t6 = (): void => {
  it("skips a directory or FIFO tracked as a file", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    mkdirSync(join(repo, "directory"));
    const fifoPath = join(repo, "pipe");
    execFileSync(findMkfifo(), [fifoPath]);
    expect(lstatSync(fifoPath).isFIFO()).toBe(true);

    const staged = await stage(repo, scanRoot, new Set(["directory", "pipe"]), MAX_FILE_BYTES);

    expect([...staged]).toEqual([]);
    expect(existsSync(join(scanRoot, "directory"))).toBe(false);
    expect(existsSync(join(scanRoot, "pipe"))).toBe(false);
  });
};

const stagetrackedgitleaksfiles_t7 = (): void => {
  it.skipIf(!caseInsensitiveTmpFs)(
    "preserves manifest spelling when the volume resolves different casing",
    async () => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      writeFile(repo, "src/CaseProbe", "case-sensitive synthetic text\n");

      const trackedPath = "src/caseprobe";
      const staged = await stage(repo, scanRoot, new Set([trackedPath]), MAX_FILE_BYTES);

      expect([...staged]).toEqual([trackedPath]);
      expect(readFileSync(join(scanRoot, trackedPath), "utf8")).toBe(
        "case-sensitive synthetic text\n",
      );
    },
  );
};

const stagetrackedgitleaksfiles_t8 = (): void => {
  it("copies from the opened inode if the pathname is replaced during copying", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    const sourcePath = join(repo, "tracked.txt");
    const originalPath = join(repo, "original.txt");
    writeFileSync(sourcePath, "original synthetic text\n");

    // The swap lands right after the pinned descriptor is opened, so the
    // bytes must come from that descriptor, not from the pathname.
    const openedPath = join(realpathSync(repo), "tracked.txt");
    fsMock.setAfterOpen((path) => {
      if (path !== openedPath) return;
      fsMock.clearAfterOpen();
      renameSync(sourcePath, originalPath);
      writeFileSync(sourcePath, "replacement synthetic text\n");
    });
    const staged = await stage(repo, scanRoot, new Set(["tracked.txt"]), MAX_FILE_BYTES).finally(
      () => {
        fsMock.clearAfterOpen();
      },
    );

    expect([...staged]).toEqual(["tracked.txt"]);
    expect(readFileSync(join(scanRoot, "tracked.txt"), "utf8")).toBe("original synthetic text\n");
  });
};

const stageWithDirectorySwap = async (
  repo: string,
  outside: string,
  scanRoot: string,
): Promise<ReadonlySet<string>> => {
  // The directory walk is memoized per run, so a swap after the first
  // file's check is not seen by it: the per-file realpath must refuse b.
  const root = realpathSync(repo);
  const swapped = Promise.withResolvers<undefined>();
  fsMock.setLstatGate(async (path) => {
    if (path === join(root, "d", "b.txt")) await swapped.promise;
  });
  fsMock.setAfterOpen((path) => {
    if (path !== join(root, "d", "a.txt")) return;
    fsMock.clearAfterOpen();
    renameSync(join(repo, "d"), join(repo, "d-original"));
    symlinkSync(outside, join(repo, "d"), "dir");
    swapped.resolve(undefined);
  });
  try {
    return await stage(repo, scanRoot, new Set(["d/a.txt", "d/b.txt"]), MAX_FILE_BYTES);
  } finally {
    fsMock.clearLstatGate();
    fsMock.clearAfterOpen();
  }
};

const stagetrackedgitleaksfiles_t9 = (): void => {
  it("does not copy a file whose directory was swapped to an outside symlink after the first file", async () => {
    const repo = makeRoot();
    const outside = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "d/a.txt", "first synthetic text\n");
    writeFile(repo, "d/b.txt", "second synthetic text\n");
    writeFile(outside, "b.txt", "outside synthetic text\n");

    const staged = await stageWithDirectorySwap(repo, outside, scanRoot);

    expect([...staged]).toEqual(["d/a.txt"]);
    expect(existsSync(join(scanRoot, "d", "b.txt"))).toBe(false);
  });
};

const stagetrackedgitleaksfiles_t10 = (): void => {
  it("an abort during the streamed copy of a file over the cap leaves no late writes", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    const size = 32 * 1024 * 1024;
    writeBytes(repo, "big.bin", Buffer.alloc(size, 0x61));
    const copy = join(scanRoot, "big.bin");

    const controller = new AbortController();
    // The staging leaf exists once the stream starts; abort on the next
    // timer tick, while the 32 MiB copy is still running.
    fsMock.setAfterOpen((path) => {
      if (path !== copy) return;
      fsMock.clearAfterOpen();
      setTimeout(() => {
        controller.abort();
      }, 0);
    });
    try {
      await expect(
        stage(repo, scanRoot, new Set(["big.bin"]), 1024, controller.signal),
      ).rejects.toThrow(/abort/i);
    } finally {
      fsMock.clearAfterOpen();
    }

    const settled = statSync(copy).size;
    expect(settled).toBeLessThan(size);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(statSync(copy).size).toBe(settled);
  });
};

const stagetrackedgitleaksfiles_t11 = (): void => {
  it("skips a tracked file swapped to a FIFO between validation and open without blocking", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "tracked.txt", "tracked synthetic text\n");
    // The adapter opens the canonical spelling — the swap lands in the
    // lstat→open window, after every validation already passed on the
    // regular file. A writerless FIFO blocks a read-only open forever;
    // the fstat/inode gate alone cannot help a call that never returns.
    fsMock.clearOpenFlags();
    fsMock.setFifoSwap({
      target: join(realpathSync(repo), "tracked.txt"),
      mkfifo: findMkfifo(),
    });
    try {
      const staged = await stage(repo, scanRoot, new Set(["tracked.txt"]), MAX_FILE_BYTES);
      expect([...staged]).toEqual([]);
      expect(existsSync(join(scanRoot, "tracked.txt"))).toBe(false);
    } finally {
      fsMock.clearFifoSwap();
    }
    const flags = fsMock.recordedOpenFlags();
    expect(flags).toEqual([expect.any(Number)]);
    expect((flags[0] ?? 0) & constants.O_NOFOLLOW).not.toBe(0);
    expect((flags[0] ?? 0) & constants.O_NONBLOCK).not.toBe(0);
  });
};

describe("stageTrackedGitleaksFiles", () => {
  stagetrackedgitleaksfiles_t1();
  stagetrackedgitleaksfiles_t2();
  stagetrackedgitleaksfiles_t3();
  stagetrackedgitleaksfiles_t4();
  stagetrackedgitleaksfiles_t5();
  stagetrackedgitleaksfiles_t6();
  stagetrackedgitleaksfiles_t7();
  stagetrackedgitleaksfiles_t8();
  stagetrackedgitleaksfiles_t9();
  stagetrackedgitleaksfiles_t10();
  stagetrackedgitleaksfiles_t11();
});
