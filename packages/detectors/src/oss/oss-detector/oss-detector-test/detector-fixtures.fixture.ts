import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { DetectorInput, DetectorResult, FileItem } from "@codescan/core";
import type { Mock } from "vitest";
import { expect, onTestFinished, vi } from "vitest";

import type { FioPool } from "../../corp-toml/fio-pool.js";
import type { GitleaksBinaryDeps } from "../../corp-toml/gitleaks-binary.js";
import type { OssExecFileFn } from "../../gitleaks-tmp-sweep/gitleaks.adapter.js";
import type { OssDetector, OssDetectorOptions } from "../oss.detector.js";
import { createOssDetector } from "../oss.detector.js";

/** Hex digits of a SHA-256 digest. */
const SHA256_LENGTH = 64;

export const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-det-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const makeTrackedRepo = (trackedPaths: ReadonlySet<string>): string => {
  const root = makeTmp();
  trackedPaths.forEach((path) => {
    const absolutePath = join(root, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, "tracked fixture\n");
  });
  return root;
};

export const item = (path: string, text: string): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "0".repeat(SHA256_LENGTH),
  sizeBytes: text.length,
  text,
});

export const input = (fileItem: FileItem): DetectorInput => ({
  item: fileItem,
  signal: new AbortController().signal,
});

export const execWithReport =
  (entries: readonly unknown[]) =>
  (_file: string, args: readonly string[]): ReturnType<OssExecFileFn> => {
    const index = args.indexOf("--report-path");
    const path = args[index + 1];
    if (path === undefined) throw new Error("no report path");
    writeFileSync(path, JSON.stringify(entries));
    return Promise.resolve({ stdout: "", stderr: "" });
  };

export const emptyExec: OssExecFileFn = execWithReport([]);

const makeRepoWithFiles = (files: ReadonlyMap<string, Buffer>): string => {
  const root = makeTmp();
  files.forEach((bytes, path) => {
    const absolutePath = join(root, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, bytes);
  });
  return root;
};

const CYRILLIC_FIRST = 0x4_10;

const CYRILLIC_LAST = 0x4_4f;

const CP1251_FIRST = 0xc0;

/** The letters that stand outside the main range. */
const CP1251_YO = new Map(Object.entries({ Ё: 0xa8, ё: 0xb8 }));

const ASCII_END = 0x80;

export const cp1251 = (text: string): Buffer =>
  Buffer.from(
    Array.from(text).map((char) => {
      const codePoint = char.codePointAt(0) ?? 0;
      const yo = CP1251_YO.get(char);
      if (yo !== undefined) return yo;
      if (codePoint >= CYRILLIC_FIRST && codePoint <= CYRILLIC_LAST) {
        return codePoint - CYRILLIC_FIRST + CP1251_FIRST;
      }
      if (codePoint < ASCII_END) return codePoint;
      throw new Error(`no cp1251 mapping for ${char}`);
    }),
  );

const execInspectingStaged =
  (
    inspect: (stagingRoot: string) => void,
    entriesFor: (stagingRoot: string) => readonly unknown[],
  ): OssExecFileFn =>
  (file, args, options) => {
    const stagingRoot = join(options.cwd, "repo");
    inspect(stagingRoot);
    return execWithReport(entriesFor(stagingRoot))(file, args);
  };

const binaryDeps: GitleaksBinaryDeps = {
  pathEnv: "/test-bin",
  stat: () => ({ isFile: () => true }),
  access: () => undefined,
  realpath: (path) => path,
  readFile: () => new Uint8Array([1]),
};

export const createTestDetector = (options: OssDetectorOptions): OssDetector =>
  createOssDetector({
    ...options,
    repoRoot: makeTrackedRepo(options.trackedPaths),
    binaryDeps,
  });

export const hangingPool = (): {
  pool: FioPool;
  signals: ReturnType<typeof vi.fn<(signal: AbortSignal | undefined) => void>>;
} => {
  const signals = vi.fn<(signal: AbortSignal | undefined) => void>();
  return {
    signals,
    pool: {
      scan: (_text, signal) => {
        signals(signal);
        // Tinypool fast-path: an already-aborted signal rejects at
        // dispatch, before any worker is touched.
        if (signal?.aborted === true) {
          return Promise.reject(new Error("already aborted"));
        }
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        });
      },
      close: () => Promise.resolve(),
    },
  };
};

const SQL_PATH = "sql/pkg.pkb";

export const SQL_MARKER_TEXT =
  "-- synthetic package\n-- header\n-- Для служебного пользования\nv := 1;\n";

export const stageSqlBytes = async (
  source: Buffer,
  maxFileBytes: number,
): Promise<Buffer | undefined> => {
  const staged = vi.fn<(bytes: Buffer) => void>();
  const detector = createOssDetector({
    repoRoot: makeRepoWithFiles(new Map([[SQL_PATH, source]])),
    trackedPaths: new Set([SQL_PATH]),
    maxFileBytes,
    workerCount: 0,
    exec: execInspectingStaged(
      (root) => {
        staged(readFileSync(join(root, SQL_PATH)));
      },
      () => [],
    ),
    tmpDir: makeTmp(),
    binaryDeps,
  });
  const result = await detector.scan(input(item(SQL_PATH, SQL_MARKER_TEXT)));
  await detector.close();
  expect(result.status).toBe("ok");
  return staged.mock.calls[0]?.[0];
};

export const IDENTICAL_ENCODING_PATHS = ["a/notes.sql", "b/notes.sql"] as const;

export const IDENTICAL_ENCODING_TEXT = "-- synthetic header\n-- Коммерческая тайна\nv := 1;\n";

export const IDENTICAL_MARKER_LINE = 2;

const identicalEncodingEntries = (root: string) =>
  IDENTICAL_ENCODING_PATHS.map((path) => ({
    RuleID: "corp-confidentiality-marker",
    File: join(root, path),
    StartLine: IDENTICAL_MARKER_LINE,
    EndLine: IDENTICAL_MARKER_LINE,
    Match: "Коммерческая тайна",
  }));

const identicalEncodingFiles = (): Map<string, Buffer> =>
  new Map([
    [IDENTICAL_ENCODING_PATHS[0], cp1251(IDENTICAL_ENCODING_TEXT)],
    [IDENTICAL_ENCODING_PATHS[1], Buffer.from(IDENTICAL_ENCODING_TEXT, "utf8")],
  ]);

const recordStagedFiles =
  (staged: Mock<(path: string, bytes: Buffer) => void>) =>
  (root: string): void => {
    IDENTICAL_ENCODING_PATHS.forEach((path) => {
      staged(path, readFileSync(join(root, path)));
    });
  };

const scanBothEncodingPaths = async (detector: OssDetector): Promise<readonly DetectorResult[]> => {
  const first = await detector.scan(
    input(item(IDENTICAL_ENCODING_PATHS[0], IDENTICAL_ENCODING_TEXT)),
  );
  const second = await detector.scan(
    input(item(IDENTICAL_ENCODING_PATHS[1], IDENTICAL_ENCODING_TEXT)),
  );
  return [first, second];
};

export const scanIdenticalEncoding = async (): Promise<{
  readonly results: readonly DetectorResult[];
  readonly staged: Mock<(path: string, bytes: Buffer) => void>;
}> => {
  const staged = vi.fn<(path: string, bytes: Buffer) => void>();
  const detector = createOssDetector({
    repoRoot: makeRepoWithFiles(identicalEncodingFiles()),
    trackedPaths: new Set(IDENTICAL_ENCODING_PATHS),
    workerCount: 0,
    exec: execInspectingStaged(recordStagedFiles(staged), identicalEncodingEntries),
    tmpDir: makeTmp(),
    binaryDeps,
  });
  // Two scans, one lazily-run gitleaks: each path gets its own finding.
  const results = await scanBothEncodingPaths(detector);
  await detector.close();
  return { results, staged };
};
