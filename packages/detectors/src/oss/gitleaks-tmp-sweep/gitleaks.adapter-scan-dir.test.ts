import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  fakeExecWriting,
  makeTmp,
  registerCleanup,
  reportPathOf,
  STALE_TEMP_AGE_MS,
  tracked,
  writeRepoFile,
} from "./gitleaks.adapter.fixture.js";
import type { OssExecFileFn } from "./gitleaks.adapter.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";

vi.mock("node:fs", async (importOriginal) =>
  (await import("./gitleaks.adapter.fs-mock.fixture.js")).mockNodeFs(importOriginal),
);
vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./gitleaks.adapter.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);
registerCleanup();

describe("runGitleaksScan: private scan dir permissions", () => {
  it("the private scan dir is 0700 while gitleaks runs", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts");
    const mode = vi.fn<(value: number) => void>();
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: (_file, args) => {
        const report = reportPathOf(args);
        mode(statSync(dirname(report)).mode & 0o777);
        writeFileSync(report, "[]");
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    expect(mode.mock.calls[0]?.[0]).toBe(0o700);
  });
});

describe("runGitleaksScan: abort during staging copy", () => {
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
});

describe("runGitleaksScan: report parsing", () => {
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
});

describe("runGitleaksScan: mistyped report entry", () => {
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
});

describe("runGitleaksScan: non-object report entry", () => {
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
});

describe("runGitleaksScan: report entry without File", () => {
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
});

describe("runGitleaksScan: all-empty report entry", () => {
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
});

describe("runGitleaksScan: tmpDir inside repoRoot", () => {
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
});

describe("runGitleaksScan: report file permissions", () => {
  it("report.json is chmod 0600 inside the private temp dir", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "api.northwind.example\n");
    // The adapter deletes its temp dir in `finally`, so post-run stat is
    // impossible — but an fd opened by the fake exec keeps the inode alive
    // past rmSync (POSIX) and exposes the mode the adapter left behind.
    const reportFd = vi.fn<(fd: number) => void>();
    const result = await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: new Set(["src/tracked.ts"]),
      exec: (_file, args) => {
        const report = reportPathOf(args);
        // gitleaks writes with the process umask (~0644).
        writeFileSync(report, "[]", { mode: 0o644 });
        reportFd(openSync(report, "r"));
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(result.ok).toBe(true);
    const fd = reportFd.mock.calls[0]?.[0];
    if (fd === undefined) {
      throw new Error("fake exec did not capture the report fd");
    }
    try {
      expect(fstatSync(fd).mode & 0o777).toBe(0o600);
    } finally {
      closeSync(fd);
    }
  });
});

describe("runGitleaksScan: temp file cleanup", () => {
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
    const leftovers = readdirSync(tmp).filter((name) => name.startsWith("code-scanner-gitleaks-"));
    expect(leftovers).toEqual([]);
  });
});

describe("runGitleaksScan: temp file cleanup after an exec error", () => {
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
    expect(readdirSync(tmp).filter((name) => name.startsWith("code-scanner-gitleaks-"))).toEqual(
      [],
    );
  });
});

describe("runGitleaksScan: orphaned temp dir sweep", () => {
  it("sweeps an orphaned temp dir left by a killed run, keeps a fresh one", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "synthetic secret\n");
    const tmp = makeTmp();
    // Legacy PID-less names: age is the only gate, no PID to fabricate.
    const orphan = join(tmp, "code-scanner-gitleaks-aaaaaa");
    const fresh = join(tmp, "code-scanner-gitleaks-bbbbbb");
    [orphan, fresh].forEach((dir) => {
      mkdirSync(dir);
      writeFileSync(join(dir, "report.json"), "[]");
    });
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
});
