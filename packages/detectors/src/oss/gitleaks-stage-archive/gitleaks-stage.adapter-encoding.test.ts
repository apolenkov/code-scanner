import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  makeRoot,
  MAX_FILE_BYTES,
  registerCleanup,
  stageText,
  writeBytes,
  writeFile,
} from "./gitleaks-stage.adapter.fixture.js";
import { fsMock } from "./gitleaks-stage.adapter.fs-mock.fixture.js";
import { stageTrackedGitleaksFiles } from "./gitleaks-stage.adapter.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./gitleaks-stage.adapter.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);
/** cp1251 bytes for ASCII plus Cyrillic letters — no iconv in this
 * package: U+0410..U+044F map contiguously from 0xC0; U+0401/U+0451 sit at 0xA8/0xB8. */
const CYRILLIC_FIRST = 0x4_10;
const CYRILLIC_LAST = 0x4_4f;
const CP1251_FIRST = 0xc0;
const cp1251 = (text: string): Buffer =>
  Buffer.from(
    Array.from(text).map((char) => {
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

registerCleanup();

const countFiles = (dir: string): number =>
  readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .length;

const writeCollisionFiles = (repo: string, first: string, second: string): void => {
  writeFile(repo, first, "first synthetic text\n");
  // A case/NFC-insensitive host already maps both names to one file.
  if (!existsSync(join(repo, second))) {
    writeFile(repo, second, "second synthetic text\n");
  }
};

interface StageRequest {
  readonly repoRoot: string;
  readonly scanRoot: string;
  readonly trackedPaths: ReadonlySet<string>;
  readonly maxFileBytes: number;
  readonly signal?: AbortSignal;
}

const stage = ({ repoRoot, scanRoot, trackedPaths, maxFileBytes, signal }: StageRequest) =>
  stageTrackedGitleaksFiles({
    repoRoot,
    scanRoot,
    trackedPaths,
    maxFileBytes,
    ...(signal === undefined ? {} : { signal }),
  });

const stagetrackedgitleaksfiles_t1 = (): void => {
  it("re-encodes a cp1251 source as UTF-8 so gitleaks sees the decoded text", async () => {
    const repo = makeRoot();
    const text = "-- synthetic package\n-- header\n-- Для служебного пользования\nv := 1;\n";
    writeBytes(repo, "sql/pkg.pkb", cp1251(text));

    const copy = await stageText(repo, "sql/pkg.pkb");

    expect(copy.equals(Buffer.from(text, "utf8"))).toBe(true);
    const lines = copy.toString("utf8").split("\n");
    expect(lines[2]).toBe("-- Для служебного пользования");
    expect(lines).toHaveLength(text.split("\n").length);
  });
};

const stagetrackedgitleaksfiles_t2 = (): void => {
  it("copies a UTF-8 source byte for byte and drops only its BOM", async () => {
    const repo = makeRoot();
    const crlf = Buffer.from("-- конфиденциально\r\nkey := 'x';\r\n", "utf8");
    writeBytes(repo, "plain.sql", crlf);
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), crlf]);
    writeBytes(repo, "bom.sql", bom);

    expect((await stageText(repo, "plain.sql")).equals(crlf)).toBe(true);
    expect((await stageText(repo, "bom.sql")).equals(crlf)).toBe(true);
  });
};

const stagetrackedgitleaksfiles_t3 = (): void => {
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
};

const stagetrackedgitleaksfiles_t4 = (): void => {
  it("keeps the raw bytes of an undecodable source", async () => {
    const repo = makeRoot();
    // 0x98 has no cp1251 mapping and is invalid UTF-8 — decode fails twice.
    const undecodable = Buffer.concat([cp1251("-- заметка "), Buffer.from([0x98]), cp1251("\n")]);
    writeBytes(repo, "odd.txt", undecodable);

    expect((await stageText(repo, "odd.txt")).equals(undecodable)).toBe(true);
  });
};

const stagetrackedgitleaksfiles_t5 = (): void => {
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

    fsMock.clearLstatCalls();
    const { staged } = await stage({
      repoRoot: repo,
      scanRoot,
      trackedPaths: new Set(paths),
      maxFileBytes: MAX_FILE_BYTES,
    });

    expect(staged.size).toBe(paths.length);
    expect(fsMock.lstatCallCount()).toBeGreaterThanOrEqual(paths.length);
    expect(fsMock.lstatCallCount()).toBeLessThanOrEqual(paths.length + dirs.length);
  });
};

const stagetrackedgitleaksfiles_t6 = (): void => {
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

    const controller = new AbortController();
    // A macrotask can only run if staging yields to the event loop.
    setImmediate(() => {
      controller.abort();
    });
    await expect(
      stage({
        repoRoot: repo,
        scanRoot,
        trackedPaths: new Set(paths),
        maxFileBytes: MAX_FILE_BYTES,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/abort/i);

    const settled = countFiles(scanRoot);
    expect(settled).toBeLessThan(paths.length);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(countFiles(scanRoot)).toBe(settled);
  });
};

const stagetrackedgitleaksfiles_t7 = (): void => {
  it.each([
    ["README.md", "readme.md"],
    ["caf\u00E9.txt", "cafe\u0301.txt"],
  ])(
    "a case/NFC collision is won by the first path in input order, not by the pool race: %s vs %s",
    async (first, second) => {
      const repo = makeRoot();
      const scanRoot = join(makeRoot(), "source");
      mkdirSync(scanRoot);
      writeCollisionFiles(repo, first, second);
      // The first twin's source open is held back, so the second one
      // reaches the staging leaf first unless the order is enforced.
      fsMock.setDelayOpen({ path: join(realpathSync(repo), first), ms: 60 });
      fsMock.setFoldTargets(true);
      fsMock.clearClaimed();
      try {
        const result = await stage({
          repoRoot: repo,
          scanRoot,
          trackedPaths: new Set([first, second]),
          maxFileBytes: MAX_FILE_BYTES,
        });
        expect([...result.staged]).toEqual([first]);
        expect(result.collisions).toEqual([second]);
      } finally {
        fsMock.clearDelayOpen();
        fsMock.setFoldTargets(false);
      }
    },
  );
};

const stagetrackedgitleaksfiles_t8 = (): void => {
  it("creates staging subdirectories 0700", async () => {
    const repo = makeRoot();
    const workspace = makeRoot();
    const scanRoot = join(workspace, "source");
    mkdirSync(scanRoot);
    writeFile(repo, "a/b/file.txt", "synthetic\n");
    await stage({
      repoRoot: repo,
      scanRoot,
      trackedPaths: new Set(["a/b/file.txt"]),
      maxFileBytes: MAX_FILE_BYTES,
    });
    expect(statSync(join(scanRoot, "a")).mode & 0o777).toBe(0o700);
    expect(statSync(join(scanRoot, "a/b")).mode & 0o777).toBe(0o700);
  });
};

const stagetrackedgitleaksfiles_t9 = (): void => {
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
        stage({
          repoRoot: repo,
          scanRoot,
          trackedPaths: new Set(paths),
          maxFileBytes: MAX_FILE_BYTES,
        }),
      ).rejects.toMatchObject({
        code: "EACCES",
      });
    },
  );
};

const stagetrackedgitleaksfiles_t10 = (): void => {
  it("streams a file over the cap without decoding it", async () => {
    const repo = makeRoot();
    const source = cp1251("-- Для служебного пользования\n".repeat(4));
    writeBytes(repo, "big.sql", source);

    const copy = await stageText(repo, "big.sql", source.byteLength - 1);

    expect(copy.byteLength).toBe(source.byteLength);
    expect(copy.equals(source)).toBe(true);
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
});
