import { execFileSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { stageTrackedGitleaksFiles } from "./gitleaks-stage.adapter.js";

// node:fs/promises seam: everything delegates to the real module.
// `fifoSwap`: `open` on its target first replaces the verified leaf with a
// writerless FIFO, then performs the real open — the exact lstat→open
// window where a blocking O_RDONLY would never return. `afterOpen` runs
// right after a real open resolves (the pathname-replacement window);
// `lstatCalls` counts every lstat the staging pass makes. `delayOpen` holds
// the open of one path back; `foldTargets` makes O_EXCL creation treat
// names that differ only by case/NFC as one leaf, as a case-insensitive
// volume does, on any host filesystem.
const fsMock = vi.hoisted(() => ({
  delayOpen: undefined as
    { readonly path: string; readonly ms: number } | undefined,
  foldTargets: false,
  claimed: new Set<string>(),
  fifoSwap: undefined as
    { readonly target: string; readonly mkfifo: string } | undefined,
  openFlags: [] as number[],
  afterOpen: undefined as ((path: string) => void) | undefined,
  /** Holds one lstat back until the returned promise settles. */
  lstatGate: undefined as ((path: string) => Promise<void>) | undefined,
  lstatCalls: 0,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  const { execFileSync: execSync } = await import("node:child_process");
  return {
    ...mod,
    lstat: async (path: Parameters<typeof mod.lstat>[0]) => {
      fsMock.lstatCalls += 1;
      await fsMock.lstatGate?.(String(path));
      return mod.lstat(path);
    },
    open: async (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => {
      const swap = fsMock.fifoSwap;
      if (String(path) === swap?.target) {
        fsMock.fifoSwap = undefined;
        fsMock.openFlags.push(Number(flags));
        await mod.rm(path);
        execSync(swap.mkfifo, [String(path)]);
        // Fail fast instead of letting a missing O_NONBLOCK park a pool
        // thread on the real writerless-FIFO open below.
        if ((Number(flags) & mod.constants.O_NONBLOCK) === 0) {
          throw new Error("test guard: FIFO open requires O_NONBLOCK");
        }
      }
      if (String(path) === fsMock.delayOpen?.path) {
        await new Promise((resolve) =>
          setTimeout(resolve, fsMock.delayOpen?.ms),
        );
      }
      if (fsMock.foldTargets && (Number(flags) & mod.constants.O_EXCL) !== 0) {
        const key = String(path).normalize("NFC").toLowerCase();
        if (fsMock.claimed.has(key)) {
          throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
        }
        fsMock.claimed.add(key);
      }
      const handle = await mod.open(path, flags, mode);
      fsMock.afterOpen?.(String(path));
      return handle;
    },
  };
});

const roots: string[] = [];

afterEach(() => {
  roots
    .splice(0)
    .forEach((root) => rmSync(root, { recursive: true, force: true }));
});

const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), "gitleaks-stage-test-"));
  roots.push(root);
  return root;
};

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

const writeFile = (root: string, path: string, text: string): void => {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
};

const writeBytes = (root: string, path: string, bytes: Buffer): void => {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
};

/** Read-phase size cap the production pipeline defaults to (1 MiB). */
const MAX_FILE_BYTES = 1024 * 1024;

/** cp1251 bytes for ASCII plus Russian letters — no iconv in this
 * package: А..я are contiguous from 0xC0, Ё/ё sit at 0xA8/0xB8. */
const CYRILLIC_FIRST = 0x4_10;
const CYRILLIC_LAST = 0x4_4f;
const CP1251_FIRST = 0xc0;
const cp1251 = (text: string): Buffer =>
  Buffer.from(
    [...text].map((char) => {
      const codePoint = char.codePointAt(0) ?? 0;
      if (char === "Ё") return 0xa8;
      if (char === "ё") return 0xb8;
      if (codePoint >= CYRILLIC_FIRST && codePoint <= CYRILLIC_LAST) {
        return codePoint - CYRILLIC_FIRST + CP1251_FIRST;
      }
      if (codePoint < 0x80) return codePoint;
      throw new Error(`no cp1251 mapping for ${char}`);
    }),
  );

const stageText = async (
  root: string,
  path: string,
  maxFileBytes = MAX_FILE_BYTES,
): Promise<Buffer> => {
  const workspace = makeRoot();
  const scanRoot = join(workspace, "source");
  mkdirSync(scanRoot);
  const staged = await stageTrackedGitleaksFiles(
    root,
    scanRoot,
    new Set([path]),
    maxFileBytes,
  );
  expect([...staged]).toEqual([path]);
  return readFileSync(join(scanRoot, path));
};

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

describe("stageTrackedGitleaksFiles", () => {
  it("copies only listed regular files into a private staging tree", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "src/Tracked.ts", "tracked synthetic marker\n");
    writeFile(repo, "untracked.env", "untracked synthetic secret\n");

    const staged = await stageTrackedGitleaksFiles(
      repo,
      scanRoot,
      new Set(["src/Tracked.ts"]),
      MAX_FILE_BYTES,
    );

    expect([...staged]).toEqual(["src/Tracked.ts"]);
    expect(readFileSync(join(scanRoot, "src/Tracked.ts"), "utf8")).toBe(
      "tracked synthetic marker\n",
    );
    expect(existsSync(join(scanRoot, "untracked.env"))).toBe(false);
    expect(statSync(join(scanRoot, "src/Tracked.ts")).mode & 0o777).toBe(0o600);
  });

  it("skips a path whose staging leaf already exists (case/NFC collision) without throwing", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "a.txt", "first\n");
    writeFile(repo, "b.txt", "second\n");
    // Simulates the case-insensitive twin already staged under this name.
    writeFileSync(join(scanRoot, "a.txt"), "twin\n");

    const collisions: string[] = [];
    const staged = await stageTrackedGitleaksFiles(
      repo,
      scanRoot,
      new Set(["a.txt", "b.txt"]),
      MAX_FILE_BYTES,
      undefined,
      collisions,
    );

    expect([...staged]).toEqual(["b.txt"]);
    expect(collisions).toEqual(["a.txt"]);
    expect(readFileSync(join(scanRoot, "a.txt"), "utf8")).toBe("twin\n");
  });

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

      const collisions: string[] = [];
      const staged = await stageTrackedGitleaksFiles(
        repo,
        scanRoot,
        new Set([nested, "b.txt"]),
        MAX_FILE_BYTES,
        undefined,
        collisions,
      );

      expect([...staged]).toEqual(["b.txt"]);
      expect(collisions).toEqual([nested]);
    },
  );

  it.skipIf(process.getuid?.() === 0)(
    "an EACCES while creating the staging directory still fails the stream, it is not a collision",
    async () => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      writeFile(repo, "d/x.txt", "synthetic\n");
      chmodSync(scanRoot, 0o500);
      const collisions: string[] = [];
      try {
        await expect(
          stageTrackedGitleaksFiles(
            repo,
            scanRoot,
            new Set(["d/x.txt"]),
            MAX_FILE_BYTES,
            undefined,
            collisions,
          ),
        ).rejects.toMatchObject({ code: "EACCES" });
      } finally {
        chmodSync(scanRoot, 0o700);
      }
      expect(collisions).toEqual([]);
    },
  );

  it("skips traversal paths and internal or external symlink parents", async () => {
    const repo = makeRoot();
    const outside = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "src/tracked.ts", "tracked\n");
    writeFile(repo, "inside/secret.txt", "inside synthetic secret\n");
    writeFile(outside, "secret.txt", "outside synthetic secret\n");
    symlinkSync(join(outside, "secret.txt"), join(repo, "linked-file.txt"));
    symlinkSync(join(repo, "inside"), join(repo, "linked-inside"), "dir");
    symlinkSync(outside, join(repo, "linked-dir"), "dir");

    const staged = await stageTrackedGitleaksFiles(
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

  it("skips a directory or FIFO tracked as a file", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    mkdirSync(join(repo, "directory"));
    const fifoPath = join(repo, "pipe");
    execFileSync(findMkfifo(), [fifoPath]);
    expect(lstatSync(fifoPath).isFIFO()).toBe(true);

    const staged = await stageTrackedGitleaksFiles(
      repo,
      scanRoot,
      new Set(["directory", "pipe"]),
      MAX_FILE_BYTES,
    );

    expect([...staged]).toEqual([]);
    expect(existsSync(join(scanRoot, "directory"))).toBe(false);
    expect(existsSync(join(scanRoot, "pipe"))).toBe(false);
  });

  it.skipIf(!caseInsensitiveTmpFs)(
    "preserves manifest spelling when the volume resolves different casing",
    async () => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      writeFile(repo, "src/CaseProbe", "case-sensitive synthetic text\n");

      const trackedPath = "src/caseprobe";
      const staged = await stageTrackedGitleaksFiles(
        repo,
        scanRoot,
        new Set([trackedPath]),
        MAX_FILE_BYTES,
      );

      expect([...staged]).toEqual([trackedPath]);
      expect(readFileSync(join(scanRoot, trackedPath), "utf8")).toBe(
        "case-sensitive synthetic text\n",
      );
    },
  );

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
    fsMock.afterOpen = (path) => {
      if (path !== openedPath) return;
      fsMock.afterOpen = undefined;
      renameSync(sourcePath, originalPath);
      writeFileSync(sourcePath, "replacement synthetic text\n");
    };
    let staged: ReadonlySet<string>;
    try {
      staged = await stageTrackedGitleaksFiles(
        repo,
        scanRoot,
        new Set(["tracked.txt"]),
        MAX_FILE_BYTES,
      );
    } finally {
      fsMock.afterOpen = undefined;
    }

    expect([...staged]).toEqual(["tracked.txt"]);
    expect(readFileSync(join(scanRoot, "tracked.txt"), "utf8")).toBe(
      "original synthetic text\n",
    );
  });

  it("does not copy a file whose directory was swapped to an outside symlink after the first file", async () => {
    const repo = makeRoot();
    const outside = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "d/a.txt", "first synthetic text\n");
    writeFile(repo, "d/b.txt", "second synthetic text\n");
    writeFile(outside, "b.txt", "outside synthetic text\n");

    // The directory walk is memoized per run, so a swap after the first
    // file's check is not seen by it: the per-file realpath must refuse b.
    const root = realpathSync(repo);
    let release!: () => void;
    const swapped = new Promise<void>((resolve) => {
      release = resolve;
    });
    fsMock.lstatGate = async (path) => {
      if (path === join(root, "d", "b.txt")) await swapped;
    };
    fsMock.afterOpen = (path) => {
      if (path !== join(root, "d", "a.txt")) return;
      fsMock.afterOpen = undefined;
      renameSync(join(repo, "d"), join(repo, "d-original"));
      symlinkSync(outside, join(repo, "d"), "dir");
      release();
    };
    let staged: ReadonlySet<string>;
    try {
      staged = await stageTrackedGitleaksFiles(
        repo,
        scanRoot,
        new Set(["d/a.txt", "d/b.txt"]),
        MAX_FILE_BYTES,
      );
    } finally {
      fsMock.lstatGate = undefined;
      fsMock.afterOpen = undefined;
    }

    expect([...staged]).toEqual(["d/a.txt"]);
    expect(existsSync(join(scanRoot, "d", "b.txt"))).toBe(false);
  });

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
    fsMock.afterOpen = (path) => {
      if (path !== copy) return;
      fsMock.afterOpen = undefined;
      setTimeout(() => {
        controller.abort();
      }, 0);
    };
    try {
      await expect(
        stageTrackedGitleaksFiles(
          repo,
          scanRoot,
          new Set(["big.bin"]),
          1024,
          controller.signal,
        ),
      ).rejects.toThrow(/abort/i);
    } finally {
      fsMock.afterOpen = undefined;
    }

    const settled = statSync(copy).size;
    expect(settled).toBeLessThan(size);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(statSync(copy).size).toBe(settled);
  });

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
    fsMock.openFlags.length = 0;
    fsMock.fifoSwap = {
      target: join(realpathSync(repo), "tracked.txt"),
      mkfifo: findMkfifo(),
    };
    try {
      const staged = await stageTrackedGitleaksFiles(
        repo,
        scanRoot,
        new Set(["tracked.txt"]),
        MAX_FILE_BYTES,
      );
      expect([...staged]).toEqual([]);
      expect(existsSync(join(scanRoot, "tracked.txt"))).toBe(false);
    } finally {
      fsMock.fifoSwap = undefined;
    }
    expect(fsMock.openFlags).toEqual([expect.any(Number)]);
    expect((fsMock.openFlags[0] ?? 0) & constants.O_NOFOLLOW).not.toBe(0);
    expect((fsMock.openFlags[0] ?? 0) & constants.O_NONBLOCK).not.toBe(0);
  });

  it("re-encodes a cp1251 source as UTF-8 so gitleaks sees the decoded text", async () => {
    const repo = makeRoot();
    const text =
      "-- synthetic package\n-- header\n-- Для служебного пользования\nv := 1;\n";
    writeBytes(repo, "sql/pkg.pkb", cp1251(text));

    const copy = await stageText(repo, "sql/pkg.pkb");

    expect(copy.equals(Buffer.from(text, "utf8"))).toBe(true);
    const lines = copy.toString("utf8").split("\n");
    expect(lines[2]).toBe("-- Для служебного пользования");
    expect(lines).toHaveLength(text.split("\n").length);
  });

  it("copies a UTF-8 source byte for byte and drops only its BOM", async () => {
    const repo = makeRoot();
    const crlf = Buffer.from("-- конфиденциально\r\nkey := 'x';\r\n", "utf8");
    writeBytes(repo, "plain.sql", crlf);
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), crlf]);
    writeBytes(repo, "bom.sql", bom);

    expect((await stageText(repo, "plain.sql")).equals(crlf)).toBe(true);
    expect((await stageText(repo, "bom.sql")).equals(crlf)).toBe(true);
  });

  it("keeps the raw bytes of a binary file within the cap", async () => {
    const repo = makeRoot();
    const binary = Buffer.concat([
      Buffer.from("PK\u0003\u0004", "latin1"),
      Buffer.from([0x00, 0x00]),
      Buffer.from("AKIA0000SYNTHETIC0000\n", "latin1"),
    ]);
    writeBytes(repo, "blob.dat", binary);

    expect((await stageText(repo, "blob.dat")).equals(binary)).toBe(true);
  });

  it("keeps the raw bytes of an undecodable source", async () => {
    const repo = makeRoot();
    // 0x98 has no cp1251 mapping and is invalid UTF-8 — decode fails twice.
    const undecodable = Buffer.concat([
      cp1251("-- заметка "),
      Buffer.from([0x98]),
      cp1251("\n"),
    ]);
    writeBytes(repo, "odd.txt", undecodable);

    expect((await stageText(repo, "odd.txt")).equals(undecodable)).toBe(true);
  });

  it("lstats each file once and each directory once, not every path prefix of every file", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    const dirs = ["a", "a/b", "a/b/c", "d", "d/e"];
    const paths = dirs.flatMap((dir) =>
      Array.from({ length: 12 }, (_, index) => `${dir}/f${String(index)}.txt`),
    );
    paths.forEach((path) => writeFile(repo, path, `synthetic ${path}\n`));

    fsMock.lstatCalls = 0;
    const staged = await stageTrackedGitleaksFiles(
      repo,
      scanRoot,
      new Set(paths),
      MAX_FILE_BYTES,
    );

    expect(staged.size).toBe(paths.length);
    expect(fsMock.lstatCalls).toBeGreaterThanOrEqual(paths.length);
    expect(fsMock.lstatCalls).toBeLessThanOrEqual(paths.length + dirs.length);
  });

  it("stops promptly on abort and leaves no copy running after it settles", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    const paths = Array.from(
      { length: 600 },
      (_, index) => `d${String(index % 10)}/f${String(index)}.txt`,
    );
    paths.forEach((path) => writeFile(repo, path, `synthetic ${path}\n`));
    const countStaged = (): number =>
      readdirSync(scanRoot, { recursive: true, withFileTypes: true }).filter(
        (entry) => entry.isFile(),
      ).length;

    const controller = new AbortController();
    // A macrotask can only run if staging yields to the event loop.
    setImmediate(() => {
      controller.abort();
    });
    await expect(
      stageTrackedGitleaksFiles(
        repo,
        scanRoot,
        new Set(paths),
        MAX_FILE_BYTES,
        controller.signal,
      ),
    ).rejects.toThrow(/abort/i);

    const settled = countStaged();
    expect(settled).toBeLessThan(paths.length);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(countStaged()).toBe(settled);
  });

  it.each([
    ["README.md", "readme.md"],
    ["caf\u00E9.txt", "cafe\u0301.txt"],
  ])(
    "a case/NFC collision is won by the first path in input order, not by the pool race: %s vs %s",
    async (first, second) => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      writeFile(repo, first, "first synthetic text\n");
      // A case/NFC-insensitive host already maps both names to one file.
      if (!existsSync(join(repo, second))) {
        writeFile(repo, second, "second synthetic text\n");
      }
      // The first twin's source open is held back, so the second one
      // reaches the staging leaf first unless the order is enforced.
      fsMock.delayOpen = { path: join(realpathSync(repo), first), ms: 60 };
      fsMock.foldTargets = true;
      fsMock.claimed.clear();
      const collisions: string[] = [];
      try {
        const staged = await stageTrackedGitleaksFiles(
          repo,
          scanRoot,
          new Set([first, second]),
          MAX_FILE_BYTES,
          undefined,
          collisions,
        );
        expect([...staged]).toEqual([first]);
        expect(collisions).toEqual([second]);
      } finally {
        fsMock.delayOpen = undefined;
        fsMock.foldTargets = false;
      }
    },
  );

  it("creates staging subdirectories 0700", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "a/b/file.txt", "synthetic\n");
    await stageTrackedGitleaksFiles(
      repo,
      scanRoot,
      new Set(["a/b/file.txt"]),
      MAX_FILE_BYTES,
    );
    expect(statSync(join(scanRoot, "a")).mode & 0o777).toBe(0o700);
    expect(statSync(join(scanRoot, "a/b")).mode & 0o777).toBe(0o700);
  });

  it.skipIf(process.getuid?.() === 0)(
    "a failure of one file under the pool rejects with that error, not an AbortError",
    async () => {
      const repo = makeRoot();
      const workspace = makeRoot();
      const scanRoot = join(workspace, "source");
      mkdirSync(scanRoot);
      const paths = Array.from(
        { length: 40 },
        (_, index) => `d${String(index % 4)}/f${String(index)}.txt`,
      );
      paths.forEach((path) => writeFile(repo, path, `synthetic ${path}\n`));
      chmodSync(join(repo, "d1/f17.txt"), 0o000);
      await expect(
        stageTrackedGitleaksFiles(
          repo,
          scanRoot,
          new Set(paths),
          MAX_FILE_BYTES,
        ),
      ).rejects.toMatchObject({ code: "EACCES" });
    },
  );

  it("streams a file over the cap without decoding it", async () => {
    const repo = makeRoot();
    const source = cp1251("-- Для служебного пользования\n".repeat(4));
    writeBytes(repo, "big.sql", source);

    const copy = await stageText(repo, "big.sql", source.byteLength - 1);

    expect(copy.byteLength).toBe(source.byteLength);
    expect(copy.equals(source)).toBe(true);
  });
});
