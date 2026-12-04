import type { TokenUsage } from "@codescan/core";

import type { PiAssistantMessage } from "./jsonl-parse.js";
import { PI_DIAGNOSTICS, PI_VERDICT_MAX_ATTEMPTS } from "./pi.constants.js";
import { type PiMessageContext, runPiMessage } from "./pi-message.js";

interface PiAttemptInput {
  readonly item: { readonly text: string };
  readonly signal: AbortSignal;
}

interface PiAttemptResult {
  readonly status: "ok" | "error" | "skipped";
  readonly code?: string;
  readonly usage?: TokenUsage;
}

type PiVerdictAttempts<R extends PiAttemptResult> =
  | { readonly ok: true; readonly result: R; readonly usage: TokenUsage }
  | {
      readonly ok: false;
      readonly code: string;
      /** Tokens of earlier attempts that did answer; absent when none did. */
      readonly usage?: TokenUsage;
    };

const RETRIABLE_CODES: ReadonlySet<string> = new Set([
  PI_DIAGNOSTICS.verdictInvalid,
  PI_DIAGNOSTICS.noMessage,
  PI_DIAGNOSTICS.stopError,
  PI_DIAGNOSTICS.stopAborted,
  PI_DIAGNOSTICS.stopOther,
]);

const isRetriable = (code: string | undefined): boolean =>
  code !== undefined && RETRIABLE_CODES.has(code);

const mayRetry = (
  code: string | undefined,
  attempt: number,
  signal: AbortSignal,
): boolean =>
  isRetriable(code) && attempt < PI_VERDICT_MAX_ATTEMPTS && !signal.aborted;

const addUsage = (
  spent: TokenUsage | undefined,
  used: { readonly input: number; readonly output: number },
  attempts: number,
): TokenUsage => ({
  input: (spent?.input ?? 0) + used.input,
  output: (spent?.output ?? 0) + used.output,
  attempts,
});

const errorCode = (result: PiAttemptResult): string | undefined =>
  result.status === "error" ? result.code : undefined;

const failure = (
  code: string,
  spent: TokenUsage | undefined,
  attempt: number,
): Extract<PiVerdictAttempts<PiAttemptResult>, { readonly ok: false }> =>
  spent === undefined
    ? { ok: false, code }
    : { ok: false, code, usage: { ...spent, attempts: attempt } };

/** One Pi invocation plus bounded retries for stochastic failures: malformed
 * verdicts, a missing message and abnormal stop reasons other than `length`
 * (same input and token limit reproduce it). `usage` sums every
 * attempt — retries still cost tokens. Length, timeout, exit, spawn failure
 * and output overflow stay single-shot, and nothing retries after abort. */
export const runPiVerdictAttempts = async <R extends PiAttemptResult>(
  input: PiAttemptInput,
  context: PiMessageContext,
  invocation: string,
  fromMessage: (message: PiAssistantMessage) => R,
): Promise<PiVerdictAttempts<R>> => {
  // eslint-disable-next-line no-restricted-syntax -- retry budget: spent accumulates across a bounded loop
  let spent: TokenUsage | undefined;
  // eslint-disable-next-line no-restricted-syntax -- bounded retry counter
  for (let attempt = 1; ; attempt += 1) {
    const run = await runPiMessage(input, context, invocation);
    if (!run.ok) {
      if (mayRetry(run.code, attempt, input.signal)) continue;
      return failure(run.code, spent, attempt);
    }
    const usage = addUsage(spent, run.message.usage, attempt);
    const result = fromMessage(run.message);
    if (!mayRetry(errorCode(result), attempt, input.signal)) {
      return { ok: true, result, usage };
    }
    spent = usage;
  }
};
