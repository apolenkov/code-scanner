import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { OssExecFileFn } from "./gitleaks.adapter.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import type { ExecFileOptions } from "./gitleaks-exec.js";
import type { GitleaksReportEntry } from "./gitleaks-report.js";

// The staleness threshold of the temp sweep is one hour (spec detector-oss-rules).
const STALE_TEMP_AGE_MS = 60 * 60 * 1000;

// node:fs seam for failure injection: delegates everything to the real
// module; flags force a corp-TOML write failure (typed staging error)
// and an rmSync failure (cleanup must not mask the primary result);
// `grownSize` makes fstat under-report a file of that size (it "grew" after
// fstat), `readRequested` sums the lengths asked of source-file reads and
// `collideLeaf` makes opening that staging leaf fail with EEXIST (both are
// node:fs/promises seams below).
const fsMock = vi.hoisted(() => ({
  configWriteFail: false,
  rmFail: false,
  grownSize: -1,
  readRequested: 0,
  collideLeaf: "",
}));

vi.mock("node:fs", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs")>();
  return {
    ...mod,
    writeFileSync: (
      path: Parameters<typeof mod.writeFileSync>[0],
      data: Parameters<typeof mod.writeFileSync>[1],
      options?: Parameters<typeof mod.writeFileSync>[2],
    ) => {
      if (
        fsMock.configWriteFail &&
        String(path).endsWith("corp-gitleaks.toml")
      ) {
        throw new Error("config write failed");
      }
      mod.writeFileSync(path, data, options);
    },
    rmSync: (
      path: Parameters<typeof mod.rmSync>[0],
      options?: Parameters<typeof mod.rmSync>[1],
    ) => {
      if (fsMock.rmFail) {
        throw new Error("rm failed");
      }
      mod.rmSync(path, options);
    },
  };
});

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...mod,
    open: async (
      path: Parameters<typeof mod.open>[0],
      flags: Parameters<typeof mod.open>[1],
      mode?: Parameters<typeof mod.open>[2],
    ) => {
      // A staging leaf that already exists — what a case/NFC-colliding
      // tracked twin produces on a case-insensitive volume.
      if (
        fsMock.collideLeaf !== "" &&
        String(path).endsWith(`/repo/${fsMock.collideLeaf}`)
      ) {
        throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
      }
      const handle = await mod.open(path, flags, mode);
      return new Proxy(handle, {
        get: (target, key) => {
          if (key === "stat") {
            return async () => {
              const stat = await target.stat();
              return stat.size === fsMock.grownSize
                ? new Proxy(stat, {
                    get: (statTarget, statKey) =>
                      statKey === "size"
                        ? 0
                        : (Reflect.get(
                            statTarget,
                            statKey,
                            statTarget,
                          ) as unknown),
                  })
                : stat;
            };
          }
          if (key === "read") {
            return (
              buffer: Buffer,
              offset: number,
              length: number,
              position: number | null,
            ) => {
              fsMock.readRequested += length;
              return target.read(buffer, offset, length, position);
            };
          }
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === "function"
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value;
        },
      });
    },
  };
});

const tmpRoots: string[] = [];

afterEach(() => {
  tmpRoots
    .splice(0)
    .forEach((dir) => rmSync(dir, { recursive: true, force: true }));
});

const makeTmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "oss-test-"));
  tmpRoots.push(dir);
  return dir;
};

const writeRepoFile = (
  root: string,
  path: string,
  content: string | Buffer = "fixture\n",
): void => {
  const absolutePath = join(root, path);
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, content);
};

const reportPathOf = (args: readonly string[]): string => {
  const index = args.indexOf("--report-path");
  const path = args[index + 1];
  if (index === -1 || path === undefined) {
    throw new Error("fake exec: --report-path missing");
  }
  return path;
};

const fakeExecWriting =
  (entries: readonly GitleaksReportEntry[]): OssExecFileFn =>
  (_file, args, options: ExecFileOptions) => {
    writeFileSync(
      reportPathOf(args),
      JSON.stringify(
        entries.map((entry) => ({
          ...entry,
          File: join(options.cwd, "repo", entry.File),
        })),
      ),
    );
    return Promise.resolve({ stdout: "", stderr: "" });
  };

const tracked = new Set(["src/tracked.ts", "docs/doc.md"]);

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

const MARKER_TEXT =
  "-- synthetic package\n-- header\n-- Для служебного пользования\nv := 1;\n";
const MARKER_ENTRY: GitleaksReportEntry = {
  RuleID: "corp-confidentiality-marker",
  File: "sql/pkg.pkb",
  StartLine: 3,
  EndLine: 3,
  Match: "Для служебного пользования",
};

/** Fake exec that captures the staged bytes of sql/pkg.pkb and reports
 * the marker on line 3 — what real gitleaks does over the UTF-8 copy. */
const execCapturingStaged = (sink: { staged?: Buffer }): OssExecFileFn => {
  const write = fakeExecWriting([MARKER_ENTRY]);
  return (file, args, options) => {
    sink.staged = readFileSync(join(options.cwd, "repo", "sql/pkg.pkb"));
    return write(file, args, options);
  };
};

describe("runGitleaksScan", () => {
  it("stages a cp1251 source as UTF-8 so the marker rule matches on its line", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "sql/pkg.pkb", cp1251(MARKER_TEXT));
    const sink: { staged?: Buffer } = {};
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "[extend]\nuseDefault = true\n",
      trackedPaths: new Set(["sql/pkg.pkb"]),
      exec: execCapturingStaged(sink),
      tmpDir: makeTmp(),
    });
    expect(sink.staged?.equals(Buffer.from(MARKER_TEXT, "utf8"))).toBe(true);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const finding = result.byFile.get("sql/pkg.pkb")?.[0];
    expect(finding?.kind).toBe("confidentiality-marker");
    expect(finding?.ruleId).toBe("corp-confidentiality-marker");
    expect(finding?.startLine).toBe(3);
  });

  it("keeps the raw bytes of a file over maxFileBytes", async () => {
    const repo = makeTmp();
    const source = cp1251(MARKER_TEXT);
    writeRepoFile(repo, "sql/pkg.pkb", source);
    const sink: { staged?: Buffer } = {};
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "[extend]\nuseDefault = true\n",
      trackedPaths: new Set(["sql/pkg.pkb"]),
      maxFileBytes: source.byteLength - 1,
      exec: execCapturingStaged(sink),
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    expect(sink.staged?.equals(source)).toBe(true);
  });

  it("reads at most maxFileBytes + 1 of a file grown since fstat and stages it raw", async () => {
    const repo = makeTmp();
    const source = cp1251(MARKER_TEXT);
    writeRepoFile(repo, "sql/pkg.pkb", source);
    const maxFileBytes = source.byteLength - 1;
    fsMock.grownSize = source.byteLength;
    fsMock.readRequested = 0;
    const sink: { staged?: Buffer } = {};
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "[extend]\nuseDefault = true\n",
        trackedPaths: new Set(["sql/pkg.pkb"]),
        maxFileBytes,
        exec: execCapturingStaged(sink),
        tmpDir: makeTmp(),
      });
      expect(result.ok).toBe(true);
    } finally {
      fsMock.grownSize = -1;
    }
    expect(fsMock.readRequested).toBe(maxFileBytes + 1);
    expect(sink.staged?.equals(source)).toBe(true);
  });

  it("groups findings by tracked files, untracked are dropped", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "api.northwind.example\n");
    writeRepoFile(repo, "untracked.env", "UNTRACKED_SECRET\n");
    const entries: GitleaksReportEntry[] = [
      {
        RuleID: "corp-internal-domain",
        File: "src/tracked.ts",
        StartLine: 3,
        EndLine: 3,
        Match: "api.northwind.example",
        Secret: "api.northwind.example",
      },
      {
        RuleID: "generic-api-key",
        File: "untracked.env",
        StartLine: 1,
        Match: "SECRET=x",
      },
      {
        RuleID: "generic-api-key",
        File: "../corp-gitleaks.toml",
        StartLine: 1,
        Match: "config content",
      },
    ];
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "[extend]\nuseDefault = true\n",
      trackedPaths: new Set(["src/tracked.ts"]),
      exec: (_file, args, options) => {
        expect(options.cwd).not.toBe(repo);
        expect(args[1]).toBe(".");
        expect(existsSync(join(options.cwd, "repo/src/tracked.ts"))).toBe(true);
        expect(existsSync(join(options.cwd, "repo/untracked.env"))).toBe(false);
        writeFileSync(
          reportPathOf(args),
          JSON.stringify(
            entries.map((entry) => ({
              ...entry,
              File: join(options.cwd, "repo", entry.File),
            })),
          ),
        );
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.byFile.has("src/tracked.ts")).toBe(true);
    expect(result.byFile.has("untracked.env")).toBe(false);
    expect(result.byFile.size).toBe(1);
    const finding = result.byFile.get("src/tracked.ts")?.[0];
    expect(finding?.kind).toBe("internal-domain");
    expect(finding?.startLine).toBe(3);
  });

  it("preserves case when matching reported paths", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "Case/Tracked.ts");
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: new Set(["Case/Tracked.ts"]),
      exec: (_file, args, options) => {
        writeFileSync(
          reportPathOf(args),
          JSON.stringify([
            {
              File: join(options.cwd, "repo/case/Tracked.ts"),
              RuleID: "generic-api-key",
              StartLine: 1,
            },
          ]),
        );
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.byFile.keys()]).toEqual([]);
  });

  it("matches absolute report paths through a symlinked temp directory", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "tracked.ts");
    const target = makeTmp();
    const aliasParent = makeTmp();
    const alias = join(aliasParent, "tmp-link");
    symlinkSync(target, alias, "dir");

    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: new Set(["tracked.ts"]),
      exec: (_file, args, options) => {
        writeFileSync(
          reportPathOf(args),
          JSON.stringify([
            {
              File: join(realpathSync(options.cwd), "repo/tracked.ts"),
              RuleID: "generic-api-key",
              StartLine: 1,
            },
          ]),
        );
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: alias,
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.byFile.has("tracked.ts")).toBe(true);
  });

  it("RuleID without a corp prefix → credential-secret", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "docs/doc.md");
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([
        { RuleID: "aws-key", File: "docs/doc.md", StartLine: 1 },
      ]),
      tmpDir: makeTmp(),
    });
    expect(result.ok && result.byFile.get("docs/doc.md")?.[0]?.kind).toBe(
      "credential-secret",
    );
  });

  it("corp-confidentiality-marker → confidentiality-marker", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "docs/doc.md");
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([
        {
          RuleID: "corp-confidentiality-marker",
          File: "docs/doc.md",
          StartLine: 7,
          Match: "коммерческая тайна",
        },
      ]),
      tmpDir: makeTmp(),
    });
    expect(result.ok && result.byFile.get("docs/doc.md")?.[0]?.kind).toBe(
      "confidentiality-marker",
    );
  });

  it("preserves only allowlisted corporate rule IDs", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "docs/doc.md");
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([
        {
          RuleID: "corp-internal-domain",
          File: "docs/doc.md",
          StartLine: 1,
        },
        {
          RuleID: "corp-confidentiality-marker",
          File: "docs/doc.md",
          StartLine: 2,
        },
        { RuleID: "third-party-rule", File: "docs/doc.md", StartLine: 3 },
      ]),
      tmpDir: makeTmp(),
    });

    expect(
      result.ok &&
        result.byFile.get("docs/doc.md")?.map((finding) => finding.ruleId),
    ).toEqual([
      "corp-internal-domain",
      "corp-confidentiality-marker",
      undefined,
    ]);
  });

  it("binary ENOENT → oss-gitleaks-spawn", async () => {
    const repo = makeTmp();
    const enoent: OssExecFileFn = () => {
      const error = new Error("spawn gitleaks ENOENT") as Error & {
        code: string;
      };
      error.code = "ENOENT";
      return Promise.reject(error);
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: enoent,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-spawn" });
  });

  it("other exit → oss-gitleaks-exit", async () => {
    const repo = makeTmp();
    const failing: OssExecFileFn = () => Promise.reject(new Error("exit 1"));
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: failing,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-exit" });
  });

  it("broken report JSON → oss-gitleaks-report-parse", async () => {
    const repo = makeTmp();
    const badJson: OssExecFileFn = (_file, args) => {
      writeFileSync(reportPathOf(args), "not-json{");
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: badJson,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-report-parse" });
  });

  it("a report over the size limit → oss-gitleaks-report-parse without parsing it", async () => {
    const repo = makeTmp();
    // Valid JSON (an empty array padded with blanks): only the size limit
    // can turn it into an error. 64 MiB is the adapter's limit.
    const oversized: OssExecFileFn = (_file, args) => {
      writeFileSync(reportPathOf(args), `[${" ".repeat(64 * 1024 * 1024)}]`);
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: oversized,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-report-parse" });
  });

  it("the private scan dir is 0700 while gitleaks runs", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts");
    let mode = -1;
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: (_file, args) => {
        const report = reportPathOf(args);
        mode = statSync(dirname(report)).mode & 0o777;
        writeFileSync(report, "[]");
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    expect(mode).toBe(0o700);
  });

  it("an abort during the copy → staging error, gitleaks never spawned, scan dir removed", async () => {
    const repo = makeTmp();
    const paths = Array.from(
      { length: 400 },
      (_, index) => `d${String(index % 8)}/f${String(index)}.txt`,
    );
    paths.forEach((path) => writeRepoFile(repo, path));
    const tmp = makeTmp();
    const controller = new AbortController();
    const exec = vi.fn<OssExecFileFn>();
    // A macrotask can only run if the copy yields to the event loop.
    setImmediate(() => {
      controller.abort();
    });
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: new Set(paths),
      exec,
      tmpDir: tmp,
      signal: controller.signal,
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-staging" });
    expect(exec).not.toHaveBeenCalled();
    // No late write may recreate anything after the call returned.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(readdirSync(tmp)).toEqual([]);
  });

  it("an empty report array stays a clean scan", async () => {
    const repo = makeTmp();
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([]),
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.byFile.size).toBe(0);
  });

  it("a report array with a mistyped entry → oss-gitleaks-report-parse, not silent clean", async () => {
    const repo = makeTmp();
    const malformed: OssExecFileFn = (_file, args) => {
      writeFileSync(
        reportPathOf(args),
        JSON.stringify([
          { RuleID: "aws-key", File: "docs/doc.md", StartLine: 1 },
          { RuleID: "aws-key", File: "docs/doc.md", StartLine: "soon" },
        ]),
      );
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: malformed,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-report-parse" });
  });

  it("a non-object report entry → oss-gitleaks-report-parse", async () => {
    const repo = makeTmp();
    const malformed: OssExecFileFn = (_file, args) => {
      writeFileSync(reportPathOf(args), JSON.stringify([{ File: "x" }, 42]));
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: malformed,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-report-parse" });
  });

  it("a report entry without File → oss-gitleaks-report-parse (File is mandatory in real output)", async () => {
    const repo = makeTmp();
    const malformed: OssExecFileFn = (_file, args) => {
      writeFileSync(
        reportPathOf(args),
        JSON.stringify([
          { RuleID: "aws-key", File: "docs/doc.md", StartLine: 1 },
          { RuleID: "aws-key", StartLine: 2 },
        ]),
      );
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: malformed,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-report-parse" });
  });

  it("an all-empty report entry {} → oss-gitleaks-report-parse, not a silent skip", async () => {
    const repo = makeTmp();
    const malformed: OssExecFileFn = (_file, args) => {
      writeFileSync(reportPathOf(args), JSON.stringify([{}]));
      return Promise.resolve({ stdout: "", stderr: "" });
    };
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: malformed,
      tmpDir: makeTmp(),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-report-parse" });
  });

  it("tmpDir inside repoRoot → oss-tmp-inside-tree (self-scan forbidden)", async () => {
    const repo = makeTmp();
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([]),
      tmpDir: repo,
    });
    expect(result).toEqual({ ok: false, code: "oss-tmp-inside-tree" });
  });

  it("report.json is chmod 0600 inside the private temp dir", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "api.northwind.example\n");
    // The adapter deletes its temp dir in `finally`, so post-run stat is
    // impossible — but an fd opened by the fake exec keeps the inode alive
    // past rmSync (POSIX) and exposes the mode the adapter left behind.
    let reportFd: number | undefined;
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: new Set(["src/tracked.ts"]),
      exec: (_file, args) => {
        const report = reportPathOf(args);
        // gitleaks writes with the process umask (~0644).
        writeFileSync(report, "[]", { mode: 0o644 });
        reportFd = openSync(report, "r");
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    if (reportFd === undefined) {
      throw new Error("fake exec did not capture the report fd");
    }
    try {
      expect(fstatSync(reportFd).mode & 0o777).toBe(0o600);
    } finally {
      closeSync(reportFd);
    }
  });

  it("temp files are removed after the run (plaintext hygiene)", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "synthetic secret\n");
    const tmp = makeTmp();
    await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([]),
      tmpDir: tmp,
    });
    const leftovers = readdirSync(tmp).filter((name) =>
      name.startsWith("code-scanner-gitleaks-"),
    );
    expect(leftovers).toEqual([]);
  });

  it("temp files are removed even on an exec error", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "synthetic secret\n");
    const tmp = makeTmp();
    await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: () => Promise.reject(new Error("boom")),
      tmpDir: tmp,
    });
    expect(
      readdirSync(tmp).filter((name) =>
        name.startsWith("code-scanner-gitleaks-"),
      ),
    ).toEqual([]);
  });

  it("sweeps an orphaned temp dir left by a killed run, keeps a fresh one", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "synthetic secret\n");
    const tmp = makeTmp();
    // Legacy PID-less names: age is the only gate, no PID to fabricate.
    const orphan = join(tmp, "code-scanner-gitleaks-aaaaaa");
    const fresh = join(tmp, "code-scanner-gitleaks-bbbbbb");
    for (const dir of [orphan, fresh]) {
      mkdirSync(dir);
      writeFileSync(join(dir, "report.json"), "[]");
    }
    const longAgo = new Date(Date.now() - STALE_TEMP_AGE_MS - 60_000);
    utimesSync(orphan, longAgo, longAgo);
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([]),
      tmpDir: tmp,
    });
    expect(result.ok).toBe(true);
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  // Permissions are not enforced for root or on Windows.
  it.skipIf(process.getuid?.() === 0 || process.platform === "win32")(
    "an orphan that cannot be removed → ok:true plus an oss-gitleaks-cleanup diagnostic",
    async () => {
      const repo = makeTmp();
      writeRepoFile(repo, "src/tracked.ts", "synthetic secret\n");
      const tmp = makeTmp();
      const orphan = join(tmp, "code-scanner-gitleaks-cccccc");
      const locked = join(orphan, "locked");
      mkdirSync(locked, { recursive: true });
      writeFileSync(join(locked, "f"), "x");
      chmodSync(locked, 0o500);
      const longAgo = new Date(Date.now() - STALE_TEMP_AGE_MS - 60_000);
      utimesSync(orphan, longAgo, longAgo);
      try {
        const result = await runGitleaksScan({
          repoRoot: repo,
          configToml: "",
          trackedPaths: tracked,
          exec: fakeExecWriting([]),
          tmpDir: tmp,
        });
        expect(result.ok).toBe(true);
        expect(result.diagnostics?.map((note) => note.code)).toEqual([
          "oss-gitleaks-cleanup",
        ]);
        expect(existsSync(locked)).toBe(true);
      } finally {
        chmodSync(locked, 0o700);
      }
    },
  );

  it("passes a 16 MiB maxBuffer to execFile", async () => {
    const repo = makeTmp();
    let captured: ExecFileOptions | undefined;
    await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: (_file, args, options) => {
        captured = options;
        writeFileSync(reportPathOf(args), "[]");
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(captured?.maxBuffer).toBe(16 * 1024 * 1024);
  });

  it("mkdtemp on a non-directory tmpDir → oss-gitleaks-staging (CS-AUD-36)", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "not-a-dir.txt", "x\n");
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: fakeExecWriting([]),
      tmpDir: join(repo, "not-a-dir.txt"),
    });
    expect(result).toEqual({ ok: false, code: "oss-gitleaks-staging" });
  });

  it("corp-TOML write failure → oss-gitleaks-staging, not parse (CS-AUD-36)", async () => {
    const repo = makeTmp();
    fsMock.configWriteFail = true;
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: fakeExecWriting([]),
        tmpDir: makeTmp(),
      });
      expect(result).toEqual({ ok: false, code: "oss-gitleaks-staging" });
    } finally {
      fsMock.configWriteFail = false;
    }
  });

  it.skipIf(process.getuid?.() === 0)(
    "staging copy failure → oss-gitleaks-staging (CS-AUD-36)",
    async () => {
      const repo = makeTmp();
      writeRepoFile(repo, "locked/f.txt", "x\n");
      // Unreadable directory → lstat of the tracked file throws EACCES.
      chmodSync(join(repo, "locked"), 0o000);
      try {
        const result = await runGitleaksScan({
          repoRoot: repo,
          configToml: "",
          trackedPaths: new Set(["locked/f.txt"]),
          exec: fakeExecWriting([]),
          tmpDir: makeTmp(),
        });
        expect(result).toEqual({ ok: false, code: "oss-gitleaks-staging" });
      } finally {
        chmodSync(join(repo, "locked"), 0o700);
      }
    },
  );

  it("cleanup failure keeps the primary error code + a trace diagnostic", async () => {
    const repo = makeTmp();
    fsMock.rmFail = true;
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: () => Promise.reject(new Error("boom")),
        tmpDir: makeTmp(),
      });
      // The exit code stays primary; the cleanup failure leaves a trace —
      // a lingering plaintext temp dir must not go unnoticed.
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe("oss-gitleaks-exit");
        expect(result.diagnostics?.map((d) => d.code)).toEqual([
          "oss-gitleaks-cleanup",
        ]);
      }
    } finally {
      fsMock.rmFail = false;
    }
  });

  it("cleanup failure on a clean run → findings kept + oss-gitleaks-cleanup diagnostic", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "docs/doc.md", "api.northwind.example\n");
    fsMock.rmFail = true;
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: fakeExecWriting([
          {
            RuleID: "corp-internal-domain",
            File: "docs/doc.md",
            StartLine: 1,
            Match: "api.northwind.example",
          },
        ]),
        tmpDir: makeTmp(),
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.byFile.get("docs/doc.md")).toHaveLength(1);
        expect(result.diagnostics?.map((d) => d.code)).toEqual([
          "oss-gitleaks-cleanup",
        ]);
      }
    } finally {
      fsMock.rmFail = false;
    }
  });

  it("a colliding staging leaf → the rest is scanned + oss-gitleaks-stage-collision diagnostic", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts");
    writeRepoFile(repo, "docs/doc.md", "api.northwind.example\n");
    fsMock.collideLeaf = "src/tracked.ts";
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: fakeExecWriting([
          {
            RuleID: "corp-internal-domain",
            File: "docs/doc.md",
            StartLine: 1,
            Match: "api.northwind.example",
          },
        ]),
        tmpDir: makeTmp(),
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect([...result.byFile.keys()]).toEqual(["docs/doc.md"]);
        expect(result.diagnostics?.map((d) => d.code)).toEqual([
          "oss-gitleaks-stage-collision",
        ]);
      }
    } finally {
      fsMock.collideLeaf = "";
    }
  });

  it("a unicode/space tracked path survives staging and matches verbatim (CS-AUD-39)", async () => {
    const repo = makeTmp();
    const rel = "доки/файл с пробелом.txt";
    writeRepoFile(repo, rel, "api.northwind.example\n");
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: new Set([rel]),
      exec: fakeExecWriting([
        {
          RuleID: "corp-internal-domain",
          File: rel,
          StartLine: 1,
          Match: "api.northwind.example",
        },
      ]),
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect([...result.byFile.keys()]).toEqual([rel]);
  });
});
