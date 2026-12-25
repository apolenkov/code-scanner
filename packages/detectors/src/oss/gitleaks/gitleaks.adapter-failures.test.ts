import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { ExecFileOptions } from "../gitleaks-run/gitleaks-exec.js";
import {
  fakeExecWriting,
  makeTmp,
  registerCleanup,
  reportPathOf,
  STALE_TEMP_AGE_MS,
  tracked,
  writeRepoFile,
} from "./gitleaks.adapter.fixture.js";
import { fsMock } from "./gitleaks.adapter.fs-mock.fixture.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";

vi.mock("node:fs", async (importOriginal) =>
  (await import("./gitleaks.adapter.fs-mock.fixture.js")).mockNodeFs(importOriginal),
);
vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./gitleaks.adapter.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);
registerCleanup();

const makeOldOrphan = (tmp: string): string => {
  const orphan = join(tmp, "code-scanner-gitleaks-cccccc");
  const locked = join(orphan, "locked");
  mkdirSync(locked, { recursive: true });
  writeFileSync(join(locked, "f"), "x");
  const longAgo = new Date(Date.now() - STALE_TEMP_AGE_MS - 60_000);
  utimesSync(orphan, longAgo, longAgo);
  return orphan;
};

const domainEntry = {
  RuleID: "corp-internal-domain",
  File: "docs/doc.md",
  StartLine: 1,
  Match: "api.northwind.example",
};

describe("runGitleaksScan: orphan cleanup permission failure", () => {
  it("an orphan that cannot be removed → ok:true plus an oss-gitleaks-cleanup diagnostic", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts", "synthetic secret\n");
    const tmp = makeTmp();
    const orphan = makeOldOrphan(tmp);
    // The seam makes the sweep's rmSync fail on this orphan instead of the
    // chmod 0o500 that used to lock it: root and Windows ignore the mode,
    // and the failure must surface on every host.
    fsMock.setRmFailUnder(orphan);
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: fakeExecWriting([]),
        tmpDir: tmp,
      });
      expect(result.ok).toBe(true);
      expect(result.diagnostics?.map((note) => note.code)).toEqual(["oss-gitleaks-cleanup"]);
      expect(existsSync(orphan)).toBe(true);
    } finally {
      fsMock.setRmFailUnder("");
    }
  });
});

describe("runGitleaksScan: exec options and tmpDir validation", () => {
  it("passes a 16 MiB maxBuffer to execFile", async () => {
    const repo = makeTmp();
    const captured = vi.fn<(options: ExecFileOptions) => void>();
    await runGitleaksScan({
      repoRoot: repo,
      configToml: "",
      trackedPaths: tracked,
      exec: (_file, args, options) => {
        captured(options);
        writeFileSync(reportPathOf(args), "[]");
        return Promise.resolve({ stdout: "", stderr: "" });
      },
      tmpDir: makeTmp(),
    });
    expect(captured.mock.calls[0]?.[0]?.maxBuffer).toBe(16 * 1024 * 1024);
  });

  it("mkdtemp on a non-directory tmpDir → oss-gitleaks-staging", async () => {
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
});

describe("runGitleaksScan: config write and staging copy failures", () => {
  it("corp-TOML write failure → oss-gitleaks-staging, not parse", async () => {
    const repo = makeTmp();
    fsMock.setConfigWriteFail(true);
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
      fsMock.setConfigWriteFail(false);
    }
  });
});

describe("runGitleaksScan: staging copy failure", () => {
  it("staging copy failure → oss-gitleaks-staging", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "locked/f.txt", "x\n");
    // The seam raises EACCES on the lstat of that tracked file instead of the
    // chmod 0o000 that used to make its directory unreadable: root and
    // Windows ignore the mode, and the staging error must surface on every host.
    fsMock.setLstatFailUnder("locked/f.txt");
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
      fsMock.setLstatFailUnder("");
    }
  });
});

describe("runGitleaksScan: cleanup failure with a primary exit error", () => {
  it("cleanup failure keeps the primary error code + a trace diagnostic", async () => {
    const repo = makeTmp();
    fsMock.setRmFail(true);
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
        expect(result.diagnostics?.map((d) => d.code)).toEqual(["oss-gitleaks-cleanup"]);
      }
    } finally {
      fsMock.setRmFail(false);
    }
  });
});

describe("runGitleaksScan: cleanup failure on a clean run", () => {
  it("cleanup failure on a clean run → findings kept + oss-gitleaks-cleanup diagnostic", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "docs/doc.md", "api.northwind.example\n");
    fsMock.setRmFail(true);
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: fakeExecWriting([domainEntry]),
        tmpDir: makeTmp(),
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.byFile.get("docs/doc.md")).toHaveLength(1);
        expect(result.diagnostics?.map((d) => d.code)).toEqual(["oss-gitleaks-cleanup"]);
      }
    } finally {
      fsMock.setRmFail(false);
    }
  });
});

describe("runGitleaksScan: staging leaf collision", () => {
  it("a colliding staging leaf → the rest is scanned + oss-gitleaks-stage-collision diagnostic", async () => {
    const repo = makeTmp();
    writeRepoFile(repo, "src/tracked.ts");
    writeRepoFile(repo, "docs/doc.md", "api.northwind.example\n");
    fsMock.setCollideLeaf("src/tracked.ts");
    try {
      const result = await runGitleaksScan({
        repoRoot: repo,
        configToml: "",
        trackedPaths: tracked,
        exec: fakeExecWriting([domainEntry]),
        tmpDir: makeTmp(),
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect([...result.byFile.keys()]).toEqual(["docs/doc.md"]);
        expect(result.diagnostics?.map((d) => d.code)).toEqual(["oss-gitleaks-stage-collision"]);
      }
    } finally {
      fsMock.setCollideLeaf("");
    }
  });
});

describe("runGitleaksScan: unicode and space tracked path", () => {
  it("a unicode/space tracked path survives staging and matches verbatim", async () => {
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
