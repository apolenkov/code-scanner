// Git plumbing shared by the discovery and drift adapters: the injected
// execFile seam, the env allowlist for the child process, invocation
// error classification and `runGit`. No record parsing here — ls-files
// and porcelain shapes belong to their adapters.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { safeChildEnv } from "../child-env.js";

const BYTES_PER_KIB = 1024;
const MAX_GIT_OUTPUT_MIB = 64;

/** Plumbing stdout of a large corpus (~100k files × ~80B) must not hit
 * the default 1 MiB maxBuffer. */
const MAX_GIT_OUTPUT_BYTES = MAX_GIT_OUTPUT_MIB * BYTES_PER_KIB * BYTES_PER_KIB;

const GIT_COMMAND = "git";
/** Plumbing on a huge index is seconds; 2 min bounds a hung/frozen git. */
const GIT_TIMEOUT_MS = 120_000;
export const RECORD_SEPARATOR = "\0";

/** stderr diagnostics are truncated — git metadata, not file content. */
const MAX_STDERR_DIAGNOSTIC_CHARS = 300;

const NOT_A_REPOSITORY_PATTERN = /not a git repository/i;

/** Minimal slice of the promisified execFile result. */
export interface ExecOutput {
  readonly stdout: string;
  readonly raw?: Buffer;
  readonly stderr: string;
}

export interface ExecFileOptions {
  readonly cwd: string;
  readonly encoding: "utf8";
  readonly maxBuffer: number;
  /** Kill the child after this many ms — a hung git must not hang the scan. */
  readonly timeout: number;
}

/**
 * Injectable execFile: tests substitute recorded output, production uses
 * promisify(node:child_process execFile). Spawn with an args array only,
 * no shell (design D9).
 */
export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
) => Promise<ExecOutput>;

export const GIT_DISCOVERY_ERROR_CODES = [
  "git-not-found",
  "not-a-git-repository",
  "git-ls-files-failed",
  "git-status-failed",
  "git-rev-parse-failed",
  "git-output-unparseable",
] as const;

export type GitDiscoveryErrorCode = (typeof GIT_DISCOVERY_ERROR_CODES)[number];

/** Typed discovery error — the orchestrator maps it to exit 2. */
export interface GitDiscoveryError extends Error {
  readonly name: "GitDiscoveryError";
  readonly code: GitDiscoveryErrorCode;
}

const gitDiscoveryErrorMarker = function (): void {
  throw new Error("use gitDiscoveryError()");
};
const gitDiscoveryErrorType: typeof gitDiscoveryErrorMarker = new Proxy(gitDiscoveryErrorMarker, {
  get: (target, property): unknown => {
    if (property === "prototype") return gitDiscoveryErrorPrototype;
    if (property === "name") return "GitDiscoveryError";
    return (target as unknown as Record<PropertyKey, unknown>)[property];
  },
});
const gitDiscoveryErrorPrototype = Object.create(Error.prototype, {
  constructor: {
    value: gitDiscoveryErrorType,
    writable: true,
    enumerable: false,
    configurable: true,
  },
}) as GitDiscoveryError;

export const GitDiscoveryError = gitDiscoveryErrorType;

const gitDiscoveryError = (
  code: GitDiscoveryErrorCode,
  message: string,
  options?: ErrorOptions,
): GitDiscoveryError =>
  Object.assign(
    Reflect.construct(Error, [message, options], gitDiscoveryErrorType) as GitDiscoveryError,
    { name: "GitDiscoveryError" as const, code },
  );

const execFileAsync = promisify(execFile);

export const nodeExecFile: ExecFileFn = async (file, args, options) => {
  const output = await execFileAsync(file, [...args], {
    cwd: options.cwd,
    encoding: "buffer",
    maxBuffer: options.maxBuffer,
    timeout: options.timeout,
    killSignal: "SIGKILL",
    // Pin the C locale: the not-a-repository check matches English stderr.
    env: { ...safeChildEnv(), LC_ALL: "C" },
  });
  return { stdout: output.stdout.toString(), raw: output.stdout, stderr: output.stderr.toString() };
};

const errorFields = (error: unknown): Record<string, unknown> =>
  typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};

/** Which plumbing invocation failed — drives the error message and code. */
export interface GitInvocation {
  readonly label: string;
  readonly failureCode: GitDiscoveryErrorCode;
}

export const LS_FILES_INVOCATION: GitInvocation = {
  label: "git ls-files",
  failureCode: "git-ls-files-failed",
};
export const STATUS_INVOCATION: GitInvocation = {
  label: "git status --porcelain=v1 -z",
  failureCode: "git-status-failed",
};
export const HEAD_SHA_INVOCATION: GitInvocation = {
  label: "git rev-parse --verify HEAD",
  failureCode: "git-rev-parse-failed",
};

const stderrOf = (fields: Record<string, unknown>): string =>
  typeof fields.stderr === "string" || Buffer.isBuffer(fields.stderr)
    ? fields.stderr.toString().trim().slice(0, MAX_STDERR_DIAGNOSTIC_CHARS)
    : "";

// Node rejects a maxBuffer overflow with ERR_CHILD_PROCESS_STDIO_MAXBUFFER;
// classify it before `killed` so a huge-output repo is not misreported as
// a hung git.
const failureDetailOf = (fields: Record<string, unknown>): string => {
  if (fields.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return `output exceeded the ${String(MAX_GIT_OUTPUT_MIB)} MiB cap`;
  }
  if (fields.killed === true) {
    return `timed out after ${String(GIT_TIMEOUT_MS)} ms`;
  }
  if (typeof fields.code === "number") {
    return `exit code ${String(fields.code)}`;
  }
  return "unknown failure";
};

const classifyExecError = (error: unknown, invocation: GitInvocation): GitDiscoveryError => {
  const fields = errorFields(error);
  const stderr = stderrOf(fields);
  const options: ErrorOptions = { cause: error };
  if (fields.code === "ENOENT") {
    return gitDiscoveryError(
      "git-not-found",
      "git executable not found in PATH — install git",
      options,
    );
  }
  if (NOT_A_REPOSITORY_PATTERN.test(stderr)) {
    return gitDiscoveryError("not-a-git-repository", `${invocation.label}: ${stderr}`, options);
  }
  const detail = stderr.length > 0 ? `: ${stderr}` : "";
  return gitDiscoveryError(
    invocation.failureCode,
    `${invocation.label} failed (${failureDetailOf(fields)})${detail}`,
    options,
  );
};

/** A shipped `.git/config` can point `core.fsmonitor` at an arbitrary
 * command (tarball/vendor drops carry it — the config is not clone-only
 * state). Every plumbing call pins the hook off. `--no-optional-locks`
 * keeps `git status` from rewriting the index: a call killed at its
 * timeout (SIGKILL) would otherwise leave `.git/index.lock` behind. */
const GIT_GLOBAL_ARGS = ["--no-optional-locks", "-c", "core.fsmonitor=false"] as const;

export interface RunGitRequest {
  readonly exec: ExecFileFn;
  readonly repoRoot: string;
  readonly args: readonly string[];
  readonly invocation: GitInvocation;
}

export const runGit = (request: RunGitRequest): Promise<ExecOutput> =>
  request
    .exec(GIT_COMMAND, [...GIT_GLOBAL_ARGS, ...request.args], {
      cwd: request.repoRoot,
      encoding: "utf8",
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      timeout: GIT_TIMEOUT_MS,
    })
    .catch((error: unknown) => {
      throw classifyExecError(error, request.invocation);
    });

const FILTER_KEY = /^filter\.(.+)\.(?:clean|smudge|process)$/;

/** Names of the filter drivers among the listed config keys, each once. */
const filterDrivers = (keys: string): readonly string[] => [
  ...new Set(
    keys.split(RECORD_SEPARATOR).flatMap((key) => {
      const name = FILTER_KEY.exec(key)?.[1];
      return name === undefined ? [] : [name];
    }),
  ),
];

/** `git status` re-hashes stat-dirty files through the `filter.<name>.*`
 * drivers of the target's (untrusted) config, i.e. runs its commands.
 * Reading the config executes nothing; the returned `-c` pairs blank every
 * defined driver, which git treats as "no filter". Submodule configs are
 * out of reach here — callers pass `--ignore-submodules=all`. */
export const noFilterArgs = async (
  exec: ExecFileFn,
  repoRoot: string,
  invocation: GitInvocation,
): Promise<string[]> => {
  const { stdout } = await runGit({
    exec,
    repoRoot,
    args: ["config", "--list", "--null", "--name-only"],
    invocation,
  });
  const drivers = filterDrivers(stdout);
  // `-c` splits at the first "=", so such a driver cannot be blanked.
  if (drivers.some((name) => name.includes("="))) {
    throw gitDiscoveryError(
      invocation.failureCode,
      `${invocation.label}: refusing a git filter driver whose name contains "="`,
    );
  }
  // required=false: a blanked git-lfs style driver must not abort status.
  return drivers.flatMap((name) =>
    ["clean=", "smudge=", "process=", "required=false"].flatMap((setting) => [
      "-c",
      `filter.${name}.${setting}`,
    ]),
  );
};

export const unparseableRecord = (source: string, record: string): GitDiscoveryError =>
  gitDiscoveryError(
    "git-output-unparseable",
    `unparseable ${source} record: ${JSON.stringify(record.slice(0, MAX_STDERR_DIAGNOSTIC_CHARS))}`,
  );
