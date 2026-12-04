// HTTP adapter for the classifier gate (spec pi-classifier-gate): one
// System One call per file, four `noul` questions, the file score is the
// maximum answer. Wire contract (identical to the removed Laya adapter):
//   POST {base}/v1/systemone
//     {"model": "<id>", "state": "<file text>",
//      "questions": {"<category>": {"type": "noul", "instructions": "…"}}}
//   → 200 {"answers": {"<category>": {"noul": 0.0..1.0}}}
// The gate decides selection, so every failure is fail-open: the caller
// sends the file to Pi. The token comes from the environment by way of the
// composition root and never appears in a request URL, a log line or an
// error message; the file text never leaves the request body.

import type {
  PiGate,
  PiGateCallUsage,
  PiGateInput,
  PiGateOutcome,
} from "@codescan/core";

import { readCappedBody } from "../shared/http-body.js";
import {
  PI_GATE_CATEGORIES,
  PI_GATE_QUESTIONS,
  PI_GATE_QUESTIONS_VERSION,
  type PiGateCategory,
} from "./pi-gate.questions.js";

/** Transport failure: unreachable service, non-2xx status, timeout, abort. */
export const PI_GATE_ERROR_CODE = "pi-gate-error";
/** The service answered, but the body carries no usable verdict. */
export const PI_GATE_INVALID_CODE = "pi-gate-invalid";

const SYSTEMONE_PATH = "/v1/systemone";
const KIB = 1024;
/** Response cap — four verdicts never approach it, and an unbounded body is
 * never ingested whole. */
const RESPONSE_KIB = 32;
const MAX_RESPONSE_BYTES = RESPONSE_KIB * KIB;
const DEFAULT_CONCURRENCY = 4;

export type PiGateFetch = typeof fetch;

export interface PiGateOptions {
  /** Service base URL (loopback by default; the CLI rejects plaintext
   * remote endpoints before this adapter exists). */
  readonly url: string;
  /** Model name inside the request — a fingerprint component. */
  readonly model: string;
  readonly timeoutMs: number;
  readonly concurrency?: number;
  /** Bearer token from env; absent = open local server. */
  readonly token?: string;
  readonly fetchImpl?: PiGateFetch;
}

/** Gate identity — contract version, model and question set. It enters the
 * resume fingerprint through `streamConfigHash`, so a wording or model
 * change can never replay a selection made by another gate. */
export const piGateVersion = (model: string): string =>
  `pi-gate@1.0.0:${model}:${PI_GATE_QUESTIONS_VERSION}`;

/** Service URL under a configured base — built through the URL API, never
 * string interpolation: the base's path prefix is preserved (the service
 * may sit behind a path-routed proxy) while userinfo, query and fragment
 * are stripped so a planted credential can never ride a request URL. */
export const piGateServiceUrl = (base: string, path: string): string => {
  const url = new URL(base);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  // eslint-disable-next-line no-restricted-syntax -- trims every trailing slash of a base-path prefix
  let prefix = url.pathname;
  while (prefix.endsWith("/")) {
    prefix = prefix.slice(0, -1);
  }
  url.pathname = `${prefix}${path}`;
  return url.toString();
};

/** Endpoint URL for the System One classification call. */
export const piGateEndpoint = (base: string): string =>
  piGateServiceUrl(base, SYSTEMONE_PATH);

type JsonObject = Record<string, unknown>;

const isJsonObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isScore = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 1;

/** Highest category probability — the file score the selection compares
 * with the threshold. A missing or malformed answer is not a zero: it is
 * an unusable verdict (fail-open). */
const scoreOf = (body: JsonObject): number | undefined => {
  const answers = body.answers;
  if (!isJsonObject(answers)) return undefined;
  const scores: number[] = [];
  for (const category of PI_GATE_CATEGORIES) {
    const answer = answers[category];
    if (!isJsonObject(answer) || !isScore(answer.noul)) return undefined;
    scores.push(answer.noul);
  }
  return Math.max(...scores);
};

/** One System One request; the caller turns failures into an outcome. */
const postSystemOne = async (
  fetchImpl: PiGateFetch,
  options: PiGateOptions,
  input: PiGateInput,
  signal: AbortSignal,
): Promise<Response> =>
  fetchImpl(piGateEndpoint(options.url), {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      "content-type": "application/json",
      ...(options.token === undefined
        ? {}
        : { authorization: `Bearer ${options.token}` }),
    },
    body: JSON.stringify({
      model: options.model,
      state: input.text,
      questions: Object.fromEntries(
        PI_GATE_CATEGORIES.map((category: PiGateCategory) => [
          category,
          { type: "noul", instructions: PI_GATE_QUESTIONS[category] },
        ]),
      ),
    }),
  });

const isTokenCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The service's own token accounting — optional telemetry on a scored
 * verdict; a missing or malformed block is not an error. */
const usageOf = (body: JsonObject): PiGateCallUsage | undefined => {
  const usage = body.usage;
  if (!isJsonObject(usage)) return undefined;
  return isTokenCount(usage.input_tokens) && isTokenCount(usage.output_tokens)
    ? { input: usage.input_tokens, output: usage.output_tokens }
    : undefined;
};

/** Response → verdict: a non-2xx status, an unparsable body and a missing
 * or out-of-range answer are all unusable (fail-open), never a zero. */
const verdictOf = async (
  response: Response,
  signal: AbortSignal,
): Promise<PiGateOutcome> => {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { status: "error", code: PI_GATE_ERROR_CODE };
  }
  const text = await readCappedBody(response, {
    maxBytes: MAX_RESPONSE_BYTES,
    signal,
    abortError: () => new Error("pi-gate aborted"),
    overflowError: () => new Error("pi-gate response overflow"),
  });
  const parsed: unknown = (() => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  })();
  if (!isJsonObject(parsed)) {
    return { status: "error", code: PI_GATE_INVALID_CODE };
  }
  const score = scoreOf(parsed);
  if (score === undefined) {
    return { status: "error", code: PI_GATE_INVALID_CODE };
  }
  const usage = usageOf(parsed);
  return usage === undefined
    ? { status: "scored", score }
    : { status: "scored", score, usage };
};

const signalFor = (
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal =>
  signal === undefined
    ? AbortSignal.timeout(timeoutMs)
    : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);

/** Never throws: a transport or shape failure comes back as an `error`
 * outcome with a safe code, and nothing of the request is echoed. */
export const createPiGate = (options: PiGateOptions): PiGate => ({
  version: piGateVersion(options.model),
  concurrency: options.concurrency ?? DEFAULT_CONCURRENCY,
  timeoutMs: options.timeoutMs,
  classify: async (input: PiGateInput): Promise<PiGateOutcome> => {
    const signal = signalFor(input.signal, options.timeoutMs);
    try {
      const response = await postSystemOne(
        options.fetchImpl ?? fetch,
        options,
        input,
        signal,
      );
      return await verdictOf(response, signal);
    } catch {
      // Timeout, abort, unreachable host and body-shape failures all land
      // here as a transport failure.
      return { status: "error", code: PI_GATE_ERROR_CODE };
    }
  },
});
