import {
  existsSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  fakeExecWriting,
  makeTmp,
  registerCleanup,
  reportPathOf,
  tracked,
  writeRepoFile,
} from "./gitleaks.adapter.fixture.js";
import { fsMock } from "./gitleaks.adapter.fs-mock.fixture.js";
import type { OssExecFileFn } from "./gitleaks.adapter.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import type { GitleaksReportEntry } from "./gitleaks-report.js";

vi.mock("node:fs", async (importOriginal) =>
  (await import("./gitleaks.adapter.fs-mock.fixture.js")).mockNodeFs(
    importOriginal,
  ),
);
vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./gitleaks.adapter.fs-mock.fixture.js")).mockNodeFsPromises(
    importOriginal,
  ),
);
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

registerCleanup();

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
});
