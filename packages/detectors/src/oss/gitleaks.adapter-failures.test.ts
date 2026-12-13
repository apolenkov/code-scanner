import {
  chmodSync,
  existsSync,
  mkdirSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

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
import { fsMock } from "./gitleaks.adapter.fs-mock.fixture.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import type { ExecFileOptions } from "./gitleaks-exec.js";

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
registerCleanup();

describe("runGitleaksScan", () => {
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

  it("corp-TOML write failure → oss-gitleaks-staging, not parse", async () => {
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
    "staging copy failure → oss-gitleaks-staging",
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
