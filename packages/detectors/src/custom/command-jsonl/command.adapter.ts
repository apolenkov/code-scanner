// Command transport for a custom detector (spec detector-custom):
// spawn argv without a shell, env allowlist, file text on stdin, JSONL
// verdicts on stdout. The child-run machine is shared with the pi runner
// (../shared/child-run.ts); this module adds argv[0], cwd and custom-* codes.

import { spawn } from "node:child_process";

import type { ChildLike, ChildRunProfile } from "../../shared/child-run.js";
import { runChild } from "../../shared/child-run.js";
import { CUSTOM_ERR, customError } from "./custom.errors.js";

const KIB = 1024;
const MIB = KIB * KIB;
const OUTPUT_MIB = 4;

export const CUSTOM_DEFAULT_TIMEOUT_MS = 30_000;
export const CUSTOM_COMMAND_KILL_GRACE_MS = 5000;
/** Cap on stdout+stderr: a JSONL verdict stream is small; a runaway child
 * must not exhaust memory. */
export const CUSTOM_MAX_OUTPUT_BYTES = OUTPUT_MIB * MIB;

/** Minimal ChildProcess surface — the test injection point. */
export type CustomChildLike = ChildLike;

export type CustomSpawnFn = (
  command: string,
  args: readonly string[],
  options: { env: Record<string, string>; cwd: string },
) => CustomChildLike;

const nodeSpawn: CustomSpawnFn = (command, args, options) =>
  spawn(command, [...args], {
    env: options.env,
    cwd: options.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });

export interface CustomCommandOptions {
  /** argv[0] — binary name or path; never joined into a shell string. */
  readonly command: string;
  readonly args: readonly string[];
  /** Env allowlist — pre-built map (see customCommandEnv). */
  readonly env: Readonly<Record<string, string>>;
  /** Child working directory — the operator's config dir, never the
   * scanned repo (spec detector-custom). */
  readonly cwd: string;
  /** File text written to stdin. */
  readonly input: string;
  readonly timeoutMs: number;
  /** Grace between SIGTERM and SIGKILL. */
  readonly killGraceMs: number;
  /** Cap on stdout+stderr; overflow → kill + custom-output-overflow. */
  readonly maxOutputBytes: number;
  readonly signal?: AbortSignal;
}

export interface CustomCommandResult {
  readonly stdout: string;
  readonly stderr: string;
}

const customProfile: ChildRunProfile = {
  makeError: (kind, message) => customError(CUSTOM_ERR[kind], message),
  timeoutMessage: (timeoutMs) => `custom command exceeded ${String(timeoutMs)} ms`,
  overflowMessage: (_stream, maxBytes) => `output exceeded ${String(maxBytes)} bytes`,
  exitMessage: (code) => `custom command exited with code ${String(code ?? "null")}`,
  abortCheckAfterWiring: false,
};

/**
 * One custom-command run: stdin → stdout/stderr buffers → close. Terminal
 * states: close 0 (Ok), code ≠0 (custom-exit), timeout (SIGTERM→SIGKILL,
 * custom-timeout — also the external-abort code: the run was killed),
 * spawn error (custom-spawn-failed), output overflow
 * (custom-output-overflow). Run failures reject as CustomError (a spawnImpl
 * that throws synchronously rejects with its original error); an
 * already-aborted signal rejects before anything is spawned.
 */
export const runCustomCommand = async (
  options: CustomCommandOptions,
  spawnImpl: CustomSpawnFn = nodeSpawn,
): Promise<CustomCommandResult> =>
  runChild(
    options,
    (command, args, spawnOptions) =>
      spawnImpl(command, args, { env: spawnOptions.env, cwd: options.cwd }),
    customProfile,
  );

const BASE_ENV_KEYS = ["PATH", "HOME"] as const;

/**
 * Child env allowlist (spec: "env-allowlist (headersEnv values)"): PATH and
 * HOME pass through when present; every env var named by a headersEnv value
 * is required — a missing one is a CustomError("custom-missing-env") that
 * names the var (preflight: exit 2 with the key name). Secret values enter
 * only through env, never through config.
 */
export const customCommandEnv = (
  headersEnv: Readonly<Record<string, string>> | undefined,
  env: NodeJS.ProcessEnv,
): Record<string, string> => {
  const baseEntries = BASE_ENV_KEYS.flatMap((key) => {
    const value = env[key];
    return value === undefined ? [] : [[key, value] as const];
  });
  const headerEntries = [...new Set(Object.values(headersEnv ?? {}))].map((envName) => {
    const value = env[envName];
    if (value === undefined) {
      throw customError(
        CUSTOM_ERR.missingEnv,
        `env var "${envName}" referenced by headersEnv is not set`,
      );
    }
    return [envName, value] as const;
  });
  return Object.fromEntries([...baseEntries, ...headerEntries]);
};
