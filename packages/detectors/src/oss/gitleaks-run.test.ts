import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { OssExecFileFn } from "./gitleaks-exec.js";
import { runGitleaks } from "./gitleaks-run.js";

const workspaces: string[] = [];

const makeWorkspace = () => {
  const dir = mkdtempSync(join(tmpdir(), "gitleaks-run-"));
  workspaces.push(dir);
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
  second: () => Promise<ExecResult> = () =>
    Promise.resolve({ stdout: "", stderr: "" }),
): OssExecFileFn => {
  let calls = 0;
  const exec = () => {
    calls += 1;
    return calls === 1 ? first() : second();
  };
  return exec;
};

const invocationOf = (
  exec: OssExecFileFn,
  workspace: ReturnType<typeof makeWorkspace>,
) => ({
  exec,
  scanRoot: workspace.dir,
  configPath: join(workspace.dir, "config.toml"),
  reportPath: workspace.reportPath,
  unpackPath: workspace.unpackPath,
  archives: true,
  archiveTimeoutMs: 1000,
});

afterEach(() => {
  for (const dir of workspaces.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("runGitleaks archives", () => {
  it("reports a successful fallback run", async () => {
    const workspace = makeWorkspace();
    const exec = execOf(() =>
      Promise.reject({ code: "ETIMEDOUT", killed: true }),
    );

    const outcome = await runGitleaks(invocationOf(exec, workspace));

    expect(outcome).toMatchObject({
      ok: true,
      archiveFallback: true,
      diagnostics: [{ code: "oss-gitleaks-incomplete" }],
    });
  });

  it("keeps the path and reason of an ERR line", async () => {
    const workspace = makeWorkspace();
    const exec = execOf(() =>
      Promise.resolve({
        stdout: "",
        stderr:
          "7:48AM ERR could not copy archive file path=repo/x.tar.gz!big.zip",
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
});
