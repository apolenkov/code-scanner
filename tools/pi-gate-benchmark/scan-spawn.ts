/// <reference types="node" />

// Child-process plumbing for the benchmark harness: spawn without a shell,
// Git reads, gate URL joining. No product logic.

import { execFile, spawn } from "node:child_process";

/** Append a path to a base URL, keeping the base's path prefix. */
export const joinGatePath = (base: string, path: string): string => {
  const trimmed = base.endsWith("/") ? base.slice(0, -1) : base;
  return `${trimmed}${path}`;
};

export const run = (
  argv: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<void> =>
  new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [...argv], {
      cwd,
      env,
      shell: false,
      stdio: "inherit",
    });
    child.once("error", rejectRun);
    child.once("close", (code, signal) =>
      code === 0
        ? resolveRun()
        : rejectRun(
            new Error(
              signal === null
                ? `command exited with code ${String(code)}`
                : `command terminated by ${signal}`,
            ),
          ),
    );
  });

export const gitOut = (args: readonly string[], cwd: string): Promise<string> =>
  new Promise((resolveGit, rejectGit) => {
    execFile(
      // eslint-disable-next-line sonarjs/no-os-command-from-path -- operator-installed Git, fixed argv, no shell
      "git",
      [...args],
      { cwd, env: { PATH: process.env.PATH }, encoding: "utf8", shell: false },
      (error, stdout, stderr) =>
        error === null
          ? resolveGit(stdout.trim())
          : rejectGit(new Error(`git failed: ${stderr.trim()}`)),
    );
  });
