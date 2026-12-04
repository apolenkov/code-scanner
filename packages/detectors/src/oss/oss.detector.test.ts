import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { DetectorInput, FileItem } from "@codescan/core";
import { INTERNAL_DOMAIN_SEED } from "@codescan/core";
import { afterEach, describe, expect, it } from "vitest";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "./corp-toml.js";
import type { FioPool } from "./fio-pool.js";
import type { OssExecFileFn } from "./gitleaks.adapter.js";
import type { GitleaksBinaryDeps } from "./gitleaks-binary.js";
import type { OssDetectorOptions } from "./oss.detector.js";
import { createOssDetector } from "./oss.detector.js";

const tmpRoots: string[] = [];

afterEach(() => {
  tmpRoots
    .splice(0)
    .forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-det-test-"));
  tmpRoots.push(dir);
  return dir;
};

const makeTrackedRepo = (trackedPaths: ReadonlySet<string>): string => {
  const root = makeTmp();
  for (const path of trackedPaths) {
    const absolutePath = join(root, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, "tracked fixture\n");
  }
  return root;
};

const item = (path: string, text: string): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "0".repeat(64),
  sizeBytes: text.length,
  text,
});

const input = (fileItem: FileItem): DetectorInput => ({
  item: fileItem,
  signal: new AbortController().signal,
});

const execWithReport =
  (entries: readonly unknown[]): OssExecFileFn =>
  (_file, args) => {
    const index = args.indexOf("--report-path");
    const path = args[index + 1];
    if (path === undefined) throw new Error("no report path");
    writeFileSync(path, JSON.stringify(entries));
    return Promise.resolve({ stdout: "", stderr: "" });
  };

const emptyExec: OssExecFileFn = execWithReport([]);

/** Repo whose tracked files hold exactly the given bytes (the fixed-text
 * `makeTrackedRepo` cannot express encodings). */
const makeRepoWithFiles = (files: ReadonlyMap<string, Buffer>): string => {
  const root = makeTmp();
  for (const [path, bytes] of files) {
    const absolutePath = join(root, path);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, bytes);
  }
  return root;
};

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

/** Runs `inspect` over the staged tree (`<cwd>/repo`) gitleaks would scan, then writes a
 * report of `entriesFor(stagingRoot)`; a throw in `inspect` would surface
 * as an oss-gitleaks-exit error, so it only captures — tests assert after. */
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

// These tests inject the gitleaks process; its identity probe must also be
// synthetic so the suite works on machines without the optional binary.
const binaryDeps: GitleaksBinaryDeps = {
  pathEnv: "/test-bin",
  stat: () => ({ isFile: () => true }),
  access: () => undefined,
  realpath: (path) => path,
  readFile: () => new Uint8Array([1]),
};

const createTestDetector = (options: OssDetectorOptions) =>
  createOssDetector({
    ...options,
    repoRoot: makeTrackedRepo(options.trackedPaths),
    binaryDeps,
  });

describe("FIO roster and admitted dense input", () => {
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
        const result = await detector.scan(
          input(item("a.ts", "Салтыков-Щедрин М. Е.")),
        );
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
      const sameLine = result.findings.filter(
        (finding) => finding.excerpt === "Иван Смирнов",
      );
      expect(sameLine).toHaveLength(60_000);
      expect(sameLine.at(-1)?.span).toEqual({
        startLine: 60_000,
        endLine: 60_000,
      });
    } finally {
      await detector.close();
    }
  }, 60_000);
});

describe("createOssDetector (in-process fio, workerCount=0)", () => {
  it("merges gitleaks and FIO findings of the file", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["src/a.ts"]),
      roster: ["Петров Пётр Петрович"],
      workerCount: 0,
      exec: execWithReport([
        {
          RuleID: "corp-internal-domain",
          File: "repo/src/a.ts",
          StartLine: 2,
          EndLine: 2,
          Match: "https://api.northwind.example",
          Secret: "https://api.northwind.example",
        },
      ]),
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
    const name = result.findings.find(
      (finding) => finding.kind === "person-name",
    );
    expect(name?.engine).toBe("fio");
    expect(name?.confidence).toBe("high");
    // Contract change: findings are RAW — normalization/masking is the
    // pipeline's job (masking.service tests cover the mask itself).
    expect(name?.excerpt).toContain("Петров");
    const domain = result.findings.find(
      (finding) => finding.kind === "internal-domain",
    );
    expect(domain?.engine).toBe("gitleaks");
    expect(domain?.ruleId).toBe("corp-internal-domain");
    expect(domain?.excerpt).toContain("northwind");
  });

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

  it("passes input.signal through to the gitleaks exec options", async () => {
    const controller = new AbortController();
    let captured: AbortSignal | undefined;
    const exec: OssExecFileFn = (_file, args, options) => {
      captured = options.signal;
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
    expect(captured).toBe(controller.signal);
  });

  it("falls back to the core INTERNAL_DOMAIN_SEED for the gitleaks corp config", async () => {
    let configToml: string | undefined;
    const exec: OssExecFileFn = (file, args, options) => {
      configToml = readFileSync(
        args[args.indexOf("--config") + 1] ?? "",
        "utf8",
      );
      return execWithReport([])(file, args, options);
    };
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec,
      tmpDir: makeTmp(),
    });
    await detector.scan(input(item("a.ts", "x")));
    await detector.close();
    expect(configToml).toBe(
      buildGitleaksConfig(INTERNAL_DOMAIN_SEED, DEFAULT_MARKERS),
    );
  });

  it("a pre-aborted signal skips the file — no gitleaks spawn, no pool dispatch", async () => {
    const controller = new AbortController();
    controller.abort();
    let execCalled = false;
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: () => {
        execCalled = true;
        return Promise.reject(new Error("must not run"));
      },
      tmpDir: makeTmp(),
    });
    const result = await detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    await detector.close();
    expect(result.status).toBe("skipped");
    expect(execCalled).toBe(false);
  });

  it("an abort mid-run unwinds the gitleaks wait instead of hanging", async () => {
    const controller = new AbortController();
    const hanging: OssExecFileFn = (_file, _args, options) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener("abort", () =>
          reject(new Error("killed")),
        );
      });
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 0,
      exec: hanging,
      tmpDir: makeTmp(),
    });
    const pending = detector.scan({
      item: item("a.ts", "x"),
      signal: controller.signal,
    });
    controller.abort();
    const result = await pending;
    await detector.close();
    // A stopped run does not produce error verdicts: the group was not
    // checked — skipped, so resume re-checks it.
    expect(result.status).toBe("skipped");
  });

  it("FIO findings are detected via the worker pool (workerCount>0)", async () => {
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 2,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan(input(item("a.ts", "Олег Кузнецов")));
    await detector.close();
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings.some((f) => f.kind === "person-name")).toBe(true);
  });
});

describe("createOssDetector — fio task timeout", () => {
  /** Mimics Tinypool abort semantics: rejects the task with the signal's
   * reason when it fires (queued cancel / running termination). */
  const hangingPool = (): {
    pool: FioPool;
    signals: (AbortSignal | undefined)[];
  } => {
    const signals: (AbortSignal | undefined)[] = [];
    return {
      signals,
      pool: {
        scan: (_text, signal) => {
          signals.push(signal);
          // Tinypool fast-path: an already-aborted signal rejects at
          // dispatch, before any worker is touched.
          if (signal?.aborted === true) {
            return Promise.reject(signal.reason);
          }
          return new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason));
          });
        },
        close: () => Promise.resolve(),
      },
    };
  };

  it("a hung task past fioTaskTimeoutMs errors out as oss-fio-timeout", async () => {
    const { pool, signals } = hangingPool();
    const controller = new AbortController();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 1,
      fioTaskTimeoutMs: 30,
      createPool: () => pool,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const result = await detector.scan({
      item: item("a.ts", "текст без имён"),
      signal: controller.signal,
    });
    await detector.close();
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.code).toBe("oss-fio-timeout");
    }
    // The pool saw a composed signal: aborted by the task deadline while
    // the caller's signal stayed alive.
    expect(signals[0]).not.toBe(controller.signal);
    expect(signals[0]?.aborted).toBe(true);
    expect(controller.signal.aborted).toBe(false);
  });

  it("an external abort mid-task yields skipped, not an error", async () => {
    const { pool } = hangingPool();
    const controller = new AbortController();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 1,
      fioTaskTimeoutMs: 60_000,
      createPool: () => pool,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const pending = detector.scan({
      item: item("a.ts", "текст без имён"),
      signal: controller.signal,
    });
    controller.abort();
    const result = await pending;
    await detector.close();
    expect(result.status).toBe("skipped");
  });

  it("fioTaskTimeoutMs 0 disables composition — the pool gets the caller's signal", async () => {
    const { pool, signals } = hangingPool();
    const controller = new AbortController();
    const detector = createTestDetector({
      repoRoot: "/repo",
      trackedPaths: new Set(["a.ts"]),
      workerCount: 1,
      fioTaskTimeoutMs: 0,
      createPool: () => pool,
      exec: emptyExec,
      tmpDir: makeTmp(),
    });
    const pending = detector.scan({
      item: item("a.ts", "текст без имён"),
      signal: controller.signal,
    });
    controller.abort();
    await pending;
    await detector.close();
    expect(signals[0]).toBe(controller.signal);
  });
});

describe("createOssDetector — gitleaks staging encoding", () => {
  const SQL_PATH = "sql/pkg.pkb";
  const MARKER_TEXT =
    "-- synthetic package\n-- header\n-- Для служебного пользования\nv := 1;\n";

  const stagedBytesUnderCap = async (
    source: Buffer,
    maxFileBytes: number,
  ): Promise<Buffer | undefined> => {
    let staged: Buffer | undefined;
    const detector = createOssDetector({
      repoRoot: makeRepoWithFiles(new Map([[SQL_PATH, source]])),
      trackedPaths: new Set([SQL_PATH]),
      maxFileBytes,
      workerCount: 0,
      exec: execInspectingStaged(
        (root) => {
          staged = readFileSync(join(root, SQL_PATH));
        },
        () => [],
      ),
      tmpDir: makeTmp(),
      binaryDeps,
    });
    const result = await detector.scan(input(item(SQL_PATH, MARKER_TEXT)));
    await detector.close();
    expect(result.status).toBe("ok");
    return staged;
  };

  it("stages decoded UTF-8 under the cap and raw bytes over it", async () => {
    const source = cp1251(MARKER_TEXT);
    const underCap = await stagedBytesUnderCap(source, source.byteLength + 1);
    const overCap = await stagedBytesUnderCap(source, source.byteLength - 1);
    expect(underCap?.equals(Buffer.from(MARKER_TEXT, "utf8"))).toBe(true);
    expect(overCap?.equals(source)).toBe(true);
  });

  it("identical text in cp1251 and UTF-8 stages identical bytes, so the marker finding does not depend on the group's first path", async () => {
    const cp1251Path = "a/notes.sql";
    const utf8Path = "b/notes.sql";
    const markerLine = 2;
    const text = "-- synthetic header\n-- Коммерческая тайна\nv := 1;\n";
    const staged = new Map<string, Buffer>();
    const detector = createOssDetector({
      repoRoot: makeRepoWithFiles(
        new Map([
          [cp1251Path, cp1251(text)],
          [utf8Path, Buffer.from(text, "utf8")],
        ]),
      ),
      trackedPaths: new Set([cp1251Path, utf8Path]),
      workerCount: 0,
      exec: execInspectingStaged(
        (root) => {
          for (const path of [cp1251Path, utf8Path]) {
            staged.set(path, readFileSync(join(root, path)));
          }
        },
        (root) =>
          [cp1251Path, utf8Path].map((path) => ({
            RuleID: "corp-confidentiality-marker",
            File: join(root, path),
            StartLine: markerLine,
            EndLine: markerLine,
            Match: "Коммерческая тайна",
          })),
      ),
      tmpDir: makeTmp(),
      binaryDeps,
    });
    // Two scans, one lazily-run gitleaks: each path gets its own finding.
    const results = [
      await detector.scan(input(item(cp1251Path, text))),
      await detector.scan(input(item(utf8Path, text))),
    ];
    await detector.close();
    expect(
      staged.get(cp1251Path)?.equals(staged.get(utf8Path) ?? Buffer.alloc(0)),
    ).toBe(true);
    expect(staged.get(utf8Path)?.equals(Buffer.from(text, "utf8"))).toBe(true);
    for (const result of results) {
      expect(result.status).toBe("ok");
      if (result.status !== "ok") continue;
      const marker = result.findings.find(
        (finding) => finding.kind === "confidentiality-marker",
      );
      expect(marker?.engine).toBe("gitleaks");
      expect(marker?.span?.startLine).toBe(markerLine);
    }
  });
});
