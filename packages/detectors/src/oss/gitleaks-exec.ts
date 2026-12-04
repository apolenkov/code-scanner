// Default child-process plumbing for gitleaks: the execFile port type, its
// promisified node implementation and the allowlisted environment for the
// spawned run. Split from gitleaks.adapter.ts to keep the adapter within
// max-lines — the adapter owns error-code mapping, this file owns the wire.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

export interface ExecOutput {
  readonly stdout: string;
  readonly stderr: string;
}

export interface ExecFileOptions {
  readonly cwd: string;
  readonly timeout: number;
  readonly env: NodeJS.ProcessEnv;
  /** execFile output cap in bytes — a runaway report write to stdout
   * fails the run instead of buffering unboundedly. */
  readonly maxBuffer?: number;
  /** Scan-stop signal — abort kills the spawned process (execFile). */
  readonly signal?: AbortSignal;
}

export type OssExecFileFn = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
) => Promise<ExecOutput>;

export const GITLEAKS_BIN = "gitleaks";
export const DEFAULT_TIMEOUT_MS = 120_000;

const execFileAsync = promisify(execFile);

export const nodeExec: OssExecFileFn = async (file, args, options) => {
  const output = await execFileAsync(file, [...args], {
    cwd: options.cwd,
    encoding: "utf8",
    timeout: options.timeout,
    killSignal: "SIGKILL",
    env: options.env,
    ...(options.maxBuffer === undefined
      ? {}
      : { maxBuffer: options.maxBuffer }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  return { stdout: output.stdout, stderr: output.stderr };
};
