import type {
  FileItem,
  PiProviderConfig,
  PiThinkingLevel,
} from "@codescan/core";

import type { PiAssistantMessage } from "./jsonl-parse.js";
import { parsePiJsonl } from "./jsonl-parse.js";
import {
  PI_ERROR_CODES,
  PiError,
  piProcessEnv,
  type PiRunResult,
  piSpawnArgs,
  type PiSpawnFn,
  prepareEphemeralProfile,
  removeEphemeralProfile,
  runPiProcess,
} from "./pi.adapter.js";
import { PI_KILL_GRACE_MS, PI_MAX_OUTPUT_BYTES } from "./pi.adapter.js";
import { PI_DIAGNOSTICS } from "./pi.constants.js";

export interface PiMessageContext {
  readonly timeoutMs: number;
  readonly profileDir: string;
  readonly skillPath: string;
  /** Provider, key variable and model from the trusted configuration. */
  readonly provider: PiProviderConfig;
  /** `pi --thinking` level; `low` when absent. */
  readonly thinking?: PiThinkingLevel;
  /** Internal-domain hint line (see pi-domain-hint.ts); absent without domains. */
  readonly domainHint?: string;
  readonly envImpl?: NodeJS.ProcessEnv;
  readonly spawnImpl?: PiSpawnFn;
}

interface PiProcessInput {
  readonly item: Pick<FileItem, "text">;
  readonly signal: AbortSignal;
}

type PiMessageOutcome =
  | { readonly ok: true; readonly message: PiAssistantMessage }
  | { readonly ok: false; readonly code: string };

type PiSpawnOutcome =
  | { readonly ok: true; readonly value: PiRunResult }
  | { readonly ok: false; readonly error: unknown };

const spawnPi = (
  input: PiProcessInput,
  profileDir: string,
  context: PiMessageContext,
  invocation: string,
): Promise<PiSpawnOutcome> =>
  runPiProcess(
    {
      args: piSpawnArgs(context.skillPath, context.thinking),
      env: piProcessEnv(
        profileDir,
        context.provider.apiKeyEnv,
        context.envImpl,
      ),
      input: invocation,
      timeoutMs: context.timeoutMs,
      killGraceMs: PI_KILL_GRACE_MS,
      maxOutputBytes: PI_MAX_OUTPUT_BYTES,
      signal: input.signal,
    },
    context.spawnImpl,
  )
    .then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    // Cleanup failure must not mask the run's outcome (CS-AUD-32).
    .finally(() => removeEphemeralProfile(profileDir).catch(() => undefined));

const piMessageErrorCode = (error: unknown): string =>
  error instanceof PiError ? error.code : PI_ERROR_CODES.spawnFailed;

export const runPiMessage = async (
  input: PiProcessInput,
  context: PiMessageContext,
  invocation: string,
): Promise<PiMessageOutcome> => {
  const profile = await prepareEphemeralProfile(
    context.profileDir,
    context.provider,
  ).then(
    (dir) => ({ ok: true as const, dir }),
    () => ({ ok: false as const }),
  );
  if (!profile.ok) {
    return { ok: false, code: PI_ERROR_CODES.spawnFailed };
  }
  const run = await spawnPi(input, profile.dir, context, invocation);
  if (!run.ok) {
    return { ok: false, code: piMessageErrorCode(run.error) };
  }
  const message = parsePiJsonl(run.value.stdout);
  return message === undefined
    ? { ok: false, code: PI_DIAGNOSTICS.noMessage }
    : { ok: true, message };
};

export const isPiStopReasonOk = (reason: string): boolean =>
  reason === "stop" || reason === "end_turn";

/** Closed set of safe codes: the raw stopReason is provider-controlled and
 * must never reach diagnostics. */
const STOP_REASON_CODES: Readonly<Record<string, string>> = {
  length: PI_DIAGNOSTICS.stopLength,
  max_tokens: PI_DIAGNOSTICS.stopLength,
  error: PI_DIAGNOSTICS.stopError,
  aborted: PI_DIAGNOSTICS.stopAborted,
};

/** Fixed shape of the provider's context-overflow answer (LiteLLM over vLLM,
 * observed 2026-10-12); matched, never copied. */
const CONTEXT_EXCEEDED_PATTERN =
  /ContextWindowExceededError|maximum context length/iu;

/** Only `error` is refined by the provider text: a context overflow is
 * deterministic for the same input and must not be retried. */
export const piStopReasonCode = (
  reason: string,
  errorMessage?: string,
): string => {
  if (
    reason === "error" &&
    errorMessage !== undefined &&
    CONTEXT_EXCEEDED_PATTERN.test(errorMessage)
  ) {
    return PI_DIAGNOSTICS.contextExceeded;
  }
  return Object.hasOwn(STOP_REASON_CODES, reason)
    ? (STOP_REASON_CODES[reason] ?? PI_DIAGNOSTICS.stopOther)
    : PI_DIAGNOSTICS.stopOther;
};
