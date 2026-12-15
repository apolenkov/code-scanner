import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { stageScanDir, stageTrackedGitleaksFiles } from "./gitleaks-stage.adapter.js";

const MAX_FILE_BYTES = 1024 * 1024;
const makeRoot = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "stage-archive-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const write = (root: string, path: string, content: string | Buffer): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

interface Staged {
  readonly scanRoot: string;
  readonly tracked: ReadonlySet<string>;
  readonly names: Map<string, string>;
  readonly collisions: string[];
}

const stage = async (
  repo: string,
  paths: readonly string[],
  maxFileBytes = MAX_FILE_BYTES,
): Promise<Staged> => {
  const scanRoot = join(makeRoot(), "source");
  mkdirSync(scanRoot);
  const result = await stageTrackedGitleaksFiles({
    repoRoot: repo,
    scanRoot,
    trackedPaths: new Set(paths),
    maxFileBytes,
  });
  return {
    scanRoot,
    tracked: result.staged,
    names: new Map(result.stagedToTracked),
    collisions: [...result.collisions],
  };
};

const staging_names_t1 = (): void => {
  it("stages docx, xlsx, jar and tgz under names gitleaks unpacks", async () => {
    const repo = makeRoot();
    ["a/x.docx", "a/y.xlsx", "lib/z.jar", "pkg.tgz"].forEach((path) => {
      write(repo, path, Buffer.from([0x50, 0x4b, 0, 1]));
    });
    const { scanRoot, tracked, names } = await stage(repo, [
      "a/x.docx",
      "a/y.xlsx",
      "lib/z.jar",
      "pkg.tgz",
    ]);
    expect(Object.fromEntries(names)).toEqual({
      "a/x.docx.zip": "a/x.docx",
      "a/y.xlsx.zip": "a/y.xlsx",
      "lib/z.jar.zip": "lib/z.jar",
      "pkg.tar.gz": "pkg.tgz",
      "../text/0/a/x.docx_zip": "a/x.docx",
      "../text/1/a/y.xlsx_zip": "a/y.xlsx",
      "../text/2/lib/z.jar_zip": "lib/z.jar",
      "../text/3/pkg_tar_gz": "pkg.tgz",
    });
    expect([...tracked].sort()).toEqual(["a/x.docx", "a/y.xlsx", "lib/z.jar", "pkg.tgz"]);
    expect(existsSync(join(scanRoot, "a/x.docx.zip"))).toBe(true);
    expect(existsSync(join(scanRoot, "a/x.docx"))).toBe(false);
  });
};

const staging_names_t2 = (): void => {
  it("stages a non-archive binary up to 1 MiB as text and a bigger one as is", async () => {
    const repo = makeRoot();
    write(repo, "b/small.bin", Buffer.from([0, 1, 2]));
    write(repo, "b/big.bin", Buffer.alloc(MAX_FILE_BYTES + 1, 1));
    write(repo, "b/pic.png", Buffer.from([0, 1]));
    const { scanRoot, names } = await stage(repo, ["b/small.bin", "b/big.bin", "b/pic.png"]);
    expect(Object.fromEntries(names)).toEqual({
      "b/small.bin.codescan.txt": "b/small.bin",
      "b/big.bin": "b/big.bin",
      "b/pic.png": "b/pic.png",
    });
    expect(existsSync(join(scanRoot, "b/small.bin"))).toBe(false);
  });
};

const staging_names_t3 = (): void => {
  it("stages yarn.lock under a text name and maps it back", async () => {
    const repo = makeRoot();
    write(repo, "yarn.lock", "lock\n");
    write(repo, "sub/yarn.lock", "lock\n");
    const { scanRoot, names } = await stage(repo, ["yarn.lock", "sub/yarn.lock"]);
    expect(Object.fromEntries(names)).toEqual({
      "yarn.lock.codescan.txt": "yarn.lock",
      "sub/yarn.lock.codescan.txt": "sub/yarn.lock",
    });
    expect(existsSync(join(scanRoot, "yarn.lock.codescan.txt"))).toBe(true);
    expect(existsSync(join(scanRoot, "sub/yarn.lock.codescan.txt"))).toBe(true);
    expect(existsSync(join(scanRoot, "yarn.lock"))).toBe(false);
  });
};

const staging_names_t4 = (): void => {
  it("stages an inner-name match and a go.mod name, and maps them back", async () => {
    const repo = makeRoot();
    write(repo, "a/verification-metadata.xml", "xml\n");
    write(repo, "go.mod", "module x\n");
    const { scanRoot, names } = await stage(repo, ["a/verification-metadata.xml", "go.mod"]);
    expect(Object.fromEntries(names)).toEqual({
      "a/verification-metadata.codescan.xml": "a/verification-metadata.xml",
      "go.mod.codescan.txt": "go.mod",
    });
    expect(existsSync(join(scanRoot, "a/verification-metadata.codescan.xml"))).toBe(true);
    expect(existsSync(join(scanRoot, "go.mod.codescan.txt"))).toBe(true);
    expect(existsSync(join(scanRoot, "a/verification-metadata.xml"))).toBe(false);
    expect(existsSync(join(scanRoot, "go.mod"))).toBe(false);
  });
};

const staging_names_t5 = (): void => {
  it("an over-cap archive container is still renamed and streamed raw", async () => {
    const repo = makeRoot();
    write(repo, "big.docx", Buffer.alloc(64, 1));
    const { scanRoot, names } = await stage(repo, ["big.docx"], 16);
    expect([...names.keys()]).toEqual(["big.docx.zip", "../text/0/big.docx_zip"]);
    expect(existsSync(join(scanRoot, "big.docx.zip"))).toBe(true);
    expect(readFileSync(join(scanRoot, "../text/0/big.docx_zip"))).toEqual(Buffer.alloc(64, 1));
  });
};

const staging_names_t6 = (): void => {
  it.each([
    [["x.docx", "x.docx.zip"], "x.docx", "x.docx.zip"],
    [["x.docx.zip", "x.docx"], "x.docx.zip", "x.docx"],
  ])(
    "tracked %j: the first path wins the leaf, the twin is a collision",
    async (order, winner, loser) => {
      const repo = makeRoot();
      order.forEach((path) => {
        write(repo, path, Buffer.from([0x50, 0x4b, 0]));
      });
      const { tracked, names, collisions } = await stage(repo, order);
      expect([...tracked]).toEqual([winner]);
      expect(Object.fromEntries(names)).toEqual({
        "x.docx.zip": winner,
        "../text/0/x.docx_zip": winner,
      });
      expect(collisions).toEqual([loser]);
    },
  );
};

const staging_names_t7 = (): void => {
  it.each([
    [["x.tgz", "x.tar.gz"], "x.tgz", "x.tar.gz"],
    [["x.tar.gz", "x.tgz"], "x.tar.gz", "x.tgz"],
  ])(
    "tracked %j: .tgz and .tar.gz share one leaf, the first wins",
    async (order, winner, loser) => {
      const repo = makeRoot();
      order.forEach((path) => {
        write(repo, path, Buffer.from([0x1f, 0x8b, 0]));
      });
      const { tracked, names, collisions } = await stage(repo, order);
      expect([...tracked]).toEqual([winner]);
      expect(Object.fromEntries(names)).toEqual({
        "x.tar.gz": winner,
        "../text/0/x_tar_gz": winner,
      });
      expect(collisions).toEqual([loser]);
    },
  );
};

const staging_names_t8 = (): void => {
  it.each([
    ["x.docx", "x.docx.zip/a"],
    ["x.docx.zip/a", "x.docx"],
  ])(
    "a container whose staged name is a directory of another path (%s, %s) is a collision, not a failure",
    async (...order) => {
      const repo = makeRoot();
      order.forEach((path) => {
        write(repo, path, Buffer.from([0x50, 0x4b, 0]));
      });
      const { tracked, collisions } = await stage(repo, order);
      expect(tracked.size).toBe(1);
      expect(collisions).toHaveLength(1);
      expect(new Set([...tracked, ...collisions])).toEqual(new Set(order));
    },
  );
};

describe("staging names", () => {
  staging_names_t1();
  staging_names_t2();
  staging_names_t3();
  staging_names_t4();
  staging_names_t5();
  staging_names_t6();
  staging_names_t7();
  staging_names_t8();
});

const scan_dir_t1 = (): void => {
  it("creates the unpack dir private (0700), beside and not inside the scan tree", () => {
    const dir = makeRoot();
    const repo = makeRoot();
    const staged = stageScanDir(dir, repo);
    expect(staged.ok).toBe(true);
    if (!staged.ok) return;
    expect(statSync(staged.paths.unpackPath).mode & 0o777).toBe(0o700);
    expect(staged.paths.unpackPath.startsWith(staged.paths.scanRoot)).toBe(false);
  });
};

describe("scan dir", () => {
  scan_dir_t1();
});
