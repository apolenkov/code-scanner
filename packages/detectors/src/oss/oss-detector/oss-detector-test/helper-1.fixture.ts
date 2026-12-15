import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { DetectorInput, DetectorResult, FileItem } from "@codescan/core";
import type { Mock } from "vitest";
import { expect, it, onTestFinished, vi } from "vitest";

import type { FioPool } from "../../corp-toml/fio-pool.js";
import type { GitleaksBinaryDeps } from "../../corp-toml/gitleaks-binary.js";
import type { OssExecFileFn } from "../../gitleaks-tmp-sweep/gitleaks.adapter.js";
import type { OssDetector, OssDetectorOptions } from "../oss.detector.js";
import { createOssDetector } from "../oss.detector.js";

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
  sha256: "0".repeat(64),
  sizeBytes: text.length,
  text,
});

export const input = (fileItem: FileItem): DetectorInput => ({
  item: fileItem,
  signal: new AbortController().signal,
});

export const execWithReport =
  (entries: readonly unknown[]): OssExecFileFn =>
  (_file, args) => {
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

export const cp1251 = (text: string): Buffer =>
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

const execInspectingStaged =
  (
    inspect: (stagingRoot: string) => void,
    entriesFor: (stagingRoot: string) => readonly unknown[],
  ): OssExecFileFn =>
  (file, args, options) => {
    const stagingRoot = join(options.cwd, "repo");
    inspect(stagingRoot);
    return execWithReport(entriesFor(stagingRoot))(file, args, options);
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

export const fio_roster_and_admitted_dense_input_t1 = (): void => {
  it.each([0, 1])(
    "confirms a hyphenated roster surname with workerCount=%s",
    async (workerCount) => {
      const detector = createOssDetector({
        repoRoot: "/repo",
        trackedPaths: new Set(["a.ts"]),
        tools: ["fio"],
        workerCount,
        roster: ["Салтыков-Щедрин Михаил Евграфович"],
      });
      try {
        const result = await detector.scan(input(item("a.ts", "Салтыков-Щедрин М. Е.")));
        expect(result.status).toBe("ok");
        if (result.status !== "ok") throw new Error("expected FIO result");
        expect(result.findings).toContainEqual(
          expect.objectContaining({
            excerpt: "Салтыков-Щедрин М. Е.",
            confidence: "high",
          }),
        );
      } finally {
        await detector.close();
      }
    },
  );
};

export const fio_roster_and_admitted_dense_input_t2 = (): void => {
  it("positions every dense name within the default worker deadline", async () => {
    const text = "Иван Смирнов\n".repeat(60_000);
    const detector = createOssDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["dense.ts"]),
      tools: ["fio"],
      workerCount: 1,
      maxFileBytes: 2_097_152,
    });
    try {
      const result = await detector.scan(
        input({
          ...item("dense.ts", text),
          sizeBytes: Buffer.byteLength(text),
        }),
      );
      expect(result.status).toBe("ok");
      if (result.status !== "ok") throw new Error("expected dense FIO result");
      const sameLine = result.findings.filter((finding) => finding.excerpt === "Иван Смирнов");
      expect(sameLine).toHaveLength(60_000);
      expect(sameLine.at(-1)?.span).toEqual({
        startLine: 60_000,
        endLine: 60_000,
      });
    } finally {
      await detector.close();
    }
  }, 60_000);
};

const DOMAIN_REPORT = [
  {
    RuleID: "corp-internal-domain",
    File: "repo/src/a.ts",
    StartLine: 2,
    EndLine: 2,
    Match: "https://api.northwind.example",
    Secret: "https://api.northwind.example",
  },
];

export const in_process_fio_t1 = (): void => {
  it("merges gitleaks and FIO findings of the file", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["src/a.ts"]),
      roster: ["Петров Пётр Петрович"],
      workerCount: 0,
      exec: execWithReport(DOMAIN_REPORT),
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(
      input(item("src/a.ts", "const x = 1\n// Петров П. П. написал\n")),
    );
    await detector.close();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    const kinds = result.findings.map((finding) => finding.kind);
    expect(kinds).toContain("internal-domain");
    expect(kinds).toContain("person-name");
    const name = result.findings.find((finding) => finding.kind === "person-name");
    expect(name?.engine).toBe("fio");
    expect(name?.confidence).toBe("high");
    // Contract change: findings are RAW — normalization/masking is the
    // pipeline's job (masking.service tests cover the mask itself).
    expect(name?.excerpt).toContain("Петров");
    const domain = result.findings.find((finding) => finding.kind === "internal-domain");
    expect(domain?.engine).toBe("gitleaks");
    expect(domain?.ruleId).toBe("corp-internal-domain");
    expect(domain?.excerpt).toContain("northwind");
  });
};

export const in_process_fio_t2 = (): void => {
  it("excerpts reach the pipeline verbatim (raw contract)", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(input(item("a.ts", "Иван Смирнов")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings[0]?.excerpt).toBe("Иван Смирнов");
  });
};

export const in_process_fio_t3 = (): void => {
  it("gitleaks error → DetectorResult.error, not a throw", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: () => Promise.reject(new Error("exit 2")),
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(input(item("a.ts", "text")));
    await detector.close();
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.code).toBe("oss-gitleaks-exit");
    }
  });
};

export const in_process_fio_t4 = (): void => {
  it("passes input.signal through to the gitleaks exec options", async () => {
    const controller = new AbortController();
    const captured = vi.fn<(signal: AbortSignal | undefined) => void>();
    const exec: OssExecFileFn = (_file, args, options) => {
      captured(options.signal);
      const index = args.indexOf("--report-path");
      const path = args[index + 1];
      if (path === undefined) throw new Error("no report path");
      writeFileSync(path, "[]");
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    await detector.close();
    expect(result.status).toBe("ok");
    expect(captured.mock.calls[0]?.[0]).toBe(controller.signal);
  });
};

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
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      },
      close: () => Promise.resolve(),
    },
  };
};

const SQL_PATH = "sql/pkg.pkb";

export const MARKER_TEXT =
  "-- synthetic package\n-- header\n-- Для служебного пользования\nv := 1;\n";

export const stagedBytesUnderCap = async (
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
  const result = await detector.scan(input(item(SQL_PATH, MARKER_TEXT)));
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

export const scanIdenticalEncoding = async (): Promise<{
  readonly results: readonly DetectorResult[];
  readonly staged: Mock<(path: string, bytes: Buffer) => void>;
}> => {
  const staged = vi.fn<(path: string, bytes: Buffer) => void>();
  const detector = createOssDetector({
    repoRoot: makeRepoWithFiles(
      new Map([
        [IDENTICAL_ENCODING_PATHS[0], cp1251(IDENTICAL_ENCODING_TEXT)],
        [IDENTICAL_ENCODING_PATHS[1], Buffer.from(IDENTICAL_ENCODING_TEXT, "utf8")],
      ]),
    ),
    trackedPaths: new Set(IDENTICAL_ENCODING_PATHS),
    workerCount: 0,
    exec: execInspectingStaged((root) => {
      IDENTICAL_ENCODING_PATHS.forEach((path) => {
        staged(path, readFileSync(join(root, path)));
      });
    }, identicalEncodingEntries),
    tmpDir: makeTmp(),
    binaryDeps,
  });
  // Two scans, one lazily-run gitleaks: each path gets its own finding.
  const results = [
    await detector.scan(input(item(IDENTICAL_ENCODING_PATHS[0], IDENTICAL_ENCODING_TEXT))),
    await detector.scan(input(item(IDENTICAL_ENCODING_PATHS[1], IDENTICAL_ENCODING_TEXT))),
  ];
  await detector.close();
  return { results, staged };
};
