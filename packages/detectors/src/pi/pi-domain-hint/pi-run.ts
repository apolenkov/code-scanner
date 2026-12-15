// One run of the pi process (spec detector-pi-agent: "Tool-less spawn
// contract"). Array arguments without shell, env allowlist, stdin = one
// `/skill:code-secret-scan` invocation carrying the marker-wrapped file
// text, timeout SIGTERM→SIGKILL. Output is raw stdout for jsonl-parse;
// error codes are stable (pi-timeout, pi-spawn-failed, pi-exit,
// pi-output-overflow).

import { spawn } from "node:child_process";

import type { ChildLike, ChildRunProfile } from "../../shared/child-run.js";
import { runChild } from "../../shared/child-run.js";

export const PI_ERROR_CODES = {
  timeout: "pi-timeout",
  spawnFailed: "pi-spawn-failed",
  exit: "pi-exit",
  outputOverflow: "pi-output-overflow",
} as const;

export type PiErrorCode = (typeof PI_ERROR_CODES)[keyof typeof PI_ERROR_CODES];

export interface PiError extends Error {
  readonly name: "PiError";
  readonly code: PiErrorCode;
}

const PI_ERROR_CODE_SET: ReadonlySet<string> = new Set(Object.values(PI_ERROR_CODES));

const piErrorPrototype = Object.create(Error.prototype, {
  name: { value: "PiError" },
}) as PiError;

const piErrorCtor = function (code: PiErrorCode, message: string): PiError {
  const error = Reflect.construct(Error, [message], piErrorCtor) as PiError;
  Reflect.set(error, "code", code);
  return error;
};

Reflect.set(piErrorCtor, "prototype", piErrorPrototype);
Reflect.defineProperty(piErrorCtor, "name", { value: "PiError" });
Reflect.defineProperty(piErrorPrototype, "constructor", {
  value: piErrorCtor,
  writable: true,
  configurable: true,
});

export const PiError = piErrorCtor as unknown as {
  new (code: PiErrorCode, message: string): PiError;
  (code: PiErrorCode, message: string): PiError;
  readonly prototype: PiError;
};

export const piError = (code: PiErrorCode, message: string): PiError => new PiError(code, message);

export const isPiError = (value: unknown): value is PiError => {
  if (!(value instanceof Error) || value.name !== "PiError") {
    return false;
  }
  const code: unknown = (value as { readonly code?: unknown }).code;
  return typeof code === "string" && PI_ERROR_CODE_SET.has(code);
};

/** Result of a single pi process run. */
export interface PiRunResult {
  readonly stdout: string;
  readonly stderr: string;
}

export interface PiSpawnOptions {
  /** Arguments, no shell. */
  readonly args: readonly string[];
  /** Env allowlist — pre-built map. */
  readonly env: Readonly<Record<string, string>>;
  /** File text on stdin. */
  readonly input: string;
  readonly timeoutMs: number;
  /** Grace period between SIGTERM and SIGKILL. */
  readonly killGraceMs: number;
  /** Cap on stdout+stderr; overflow → kill + pi-output-overflow. */
  readonly maxOutputBytes: number;
  readonly signal?: AbortSignal;
}

/** Test injection point: minimal ChildProcess surface. */
export type PiChildLike = ChildLike;

export type PiSpawnFn = (
  command: string,
  args: readonly string[],
  options: { env: Record<string, string> },
) => PiChildLike;

const nodeSpawn: PiSpawnFn = (command, args, options) =>
  spawn(command, [...args], {
    env: options.env,
    stdio: ["pipe", "pipe", "pipe"],
  });

const piProfile: ChildRunProfile = {
  makeError: (kind, message) => piError(PI_ERROR_CODES[kind], message),
  timeoutMessage: (timeoutMs) => `pi exceeded ${String(timeoutMs)} ms`,
  overflowMessage: (stream, maxBytes) => `${stream} exceeded ${String(maxBytes)} bytes`,
  exitMessage: (code) => `pi exited with code ${String(code ?? "null")}`,
  abortCheckAfterWiring: true,
};

/**
 * Single pi run: stdin → stdout/stderr buffers → close. Terminal states:
 * normal close code 0 (Ok), code ≠0 (pi-exit), timeout (SIGTERM→SIGKILL,
 * pi-timeout), spawn error (pi-spawn-failed), output overflow
 * (pi-output-overflow), external abort (pi-timeout — same semantics:
 * the run was killed). The machine lives in ../shared/child-run.ts.
 */
export const runPiProcess = async (
  options: PiSpawnOptions,
  spawnImpl: PiSpawnFn = nodeSpawn,
): Promise<PiRunResult> => runChild({ ...options, command: "pi" }, spawnImpl, piProfile);

const KIB = 1024;
const MIB = KIB * KIB;
const OUTPUT_MIB = 16;
export const DEFAULT_PI_TIMEOUT_MS = 120_000;
export const PI_KILL_GRACE_MS = 5000;
export const PI_MAX_OUTPUT_BYTES = OUTPUT_MIB * MIB;
