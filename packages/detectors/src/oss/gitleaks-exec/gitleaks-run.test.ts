import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { OssExecFileFn } from "./gitleaks-exec.js";
import { runGitleaks } from "./gitleaks-run.js";

const makeWorkspace = () => {
  const dir = mkdtempSync(join(tmpdir(), "gitleaks-run-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const unpackPath = join(dir, "unpack");
  mkdirSync(unpackPath);
  return { dir, reportPath: join(dir, "report.json"), unpackPath };
};

interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
}

const execOf = (
  first: () => Promise<ExecResult>,
  second: () => Promise<ExecResult> = () => Promise.resolve({ stdout: "", stderr: "" }),
): OssExecFileFn => {
  const calls = vi.fn();
  return () => {
    const count = calls.mock.calls.length;
    calls();
    return count === 0 ? first() : second();
  };
};

const invocationOf = (exec: OssExecFileFn, workspace: ReturnType<typeof makeWorkspace>) => ({
  exec,
  scanRoot: workspace.dir,
  configPath: join(workspace.dir, "config.toml"),
  reportPath: workspace.reportPath,
  unpackPath: workspace.unpackPath,
  archives: true,
  archiveTimeoutMs: 1000,
});

const rungitleaks_archives_t1 = (): void => {
  it("reports a successful fallback run", async () => {
    const workspace = makeWorkspace();
    const exec = execOf(() =>
      Promise.reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT", killed: true })),
    );

    const outcome = await runGitleaks(invocationOf(exec, workspace));

    expect(outcome).toMatchObject({
      ok: true,
      archiveFallback: true,
      diagnostics: [{ code: "oss-gitleaks-incomplete" }],
    });
  });
};

const rungitleaks_archives_t2 = (): void => {
  it("keeps the path and reason of an ERR line", async () => {
    const workspace = makeWorkspace();
    const exec = execOf(() =>
      Promise.resolve({
        stdout: "",
        stderr: "7:48AM ERR could not copy archive file path=repo/x.tar.gz!big.zip",
      }),
    );

    const outcome = await runGitleaks(invocationOf(exec, workspace));

    expect(outcome).toMatchObject({
      ok: true,
      errSkipped: {
        paths: ["repo/x.tar.gz!big.zip"],
        unparsable: false,
        copyFailed: true,
      },
      diagnostics: [{ code: "oss-gitleaks-incomplete" }],
    });
  });
};

const rungitleaks_archives_t3 = (): void => {
  it("keeps a depth diagnostic without a fallback flag", async () => {
    const workspace = makeWorkspace();
    const exec = execOf(() =>
      Promise.resolve({
        stdout: "",
        stderr: "skipping archive: exceeds max archive depth",
      }),
    );

    const outcome = await runGitleaks(invocationOf(exec, workspace));

    expect(outcome).toMatchObject({
      ok: true,
      diagnostics: [{ code: "oss-gitleaks-incomplete" }],
    });
    expect(outcome).not.toHaveProperty("archiveFallback");
  });
};

describe("runGitleaks archives", () => {
  rungitleaks_archives_t1();
  rungitleaks_archives_t2();
  rungitleaks_archives_t3();
});
