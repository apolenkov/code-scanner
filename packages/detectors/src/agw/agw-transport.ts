// Low-level transport of the AGW client: deadline/abort wrappers, retry on
// 429/5xx, status-based error codes, JSON parsing. Split from agw.client.ts
// to keep files within max-lines and not mix the contract with mechanics.

import { setTimeout as delay } from "node:timers/promises";

import { readCappedBody } from "../shared/http-body.js";
import type { AgwFetch } from "./agw.client.js";
import type { AgwErrorCode } from "./agw.errors.js";
import { AGW_ERR, AgwError } from "./agw.errors.js";

const RETRY_BASE_MS = 250;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;

const isRetryable = (status: number): boolean =>
  status === HTTP_TOO_MANY_REQUESTS || status >= HTTP_SERVER_ERROR_MIN;

const abortable = <T>(pending: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) {
    return Promise.reject(new AgwError(AGW_ERR.deadline));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new AgwError(AGW_ERR.deadline));
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        reject(
          new AgwError(signal.aborted ? AGW_ERR.deadline : AGW_ERR.fetchFailed),
        );
      },
    );
  });
};

export const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  delay(ms, undefined, { signal }).catch((error: unknown) => {
    if (signal.aborted) throw new AgwError(AGW_ERR.deadline);
    throw error;
  });

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (body: string, code: AgwErrorCode): unknown => {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new AgwError(code);
  }
};

const parseJsonObject = (
  body: string,
  code: AgwErrorCode,
): Record<string, unknown> => {
  const value = parseJson(body, code);
  if (!isRecord(value)) {
    throw new AgwError(code);
  }
  return value;
};

interface RequestStep {
  readonly url: string;
  readonly init: RequestInit;
  readonly httpError: AgwErrorCode;
  /** Code for 400/413 — only a step that sends a body can be refused. */
  readonly rejectedError?: AgwErrorCode;
  readonly expectedStatus: number;
}

/** One fetch attempt; `undefined` marks a transport failure — the request
 * never reached the server (DNS, reset, connect timeout), so repeating it
 * is as safe as retrying a 5xx. Deadline and other errors stay fatal. */
const tryFetch = async (
  step: RequestStep,
  fetchImpl: AgwFetch,
  signal: AbortSignal,
): Promise<Awaited<ReturnType<AgwFetch>> | undefined> => {
  try {
    // `abortable` rejects immediately on an already-aborted signal without
    // ever attaching a handler to `pending`; a fetch that already rejected
    // would then surface as an unhandled rejection and take the process
    // down (Node's default --unhandled-rejections=throw). Park a no-op
    // handler before the abort check can skip the real wiring.
    const pending = fetchImpl(step.url, {
      ...step.init,
      redirect: "error",
      signal,
    });
    pending.catch(() => undefined);
    return await abortable(pending, signal);
  } catch (error) {
    if (error instanceof AgwError && error.code === AGW_ERR.fetchFailed) {
      return undefined;
    }
    throw error;
  }
};

/** Code of an unexpected response, chosen by its status alone (spec "AGW
 * error classification"): the body of an error response is never read, so
 * no server text can reach a diagnostic. */
const statusCode = (status: number, step: RequestStep): AgwErrorCode => {
  if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
    return AGW_ERR.auth;
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return AGW_ERR.rateLimited;
  }
  if (status >= HTTP_SERVER_ERROR_MIN) {
    return AGW_ERR.serverError;
  }
  if (status === HTTP_BAD_REQUEST || status === HTTP_PAYLOAD_TOO_LARGE) {
    return step.rejectedError ?? step.httpError;
  }
  return step.httpError;
};

/** Terminal error for an attempt: transport failures keep their own code,
 * a received response is classified by its status. */
const failureCode = (
  response: Awaited<ReturnType<AgwFetch>> | undefined,
  step: RequestStep,
): AgwErrorCode =>
  response === undefined
    ? AGW_ERR.fetchFailed
    : statusCode(response.status, step);

/** One HTTP step with bounded retry on 429/5xx and transport failures inside
 * the shared deadline. The expected-status body is read under
 * `maxResponseBytes` — a runaway or hostile body surfaces as
 * agw-response-overflow, never a memory sink. */
export const requestWithRetry = async (
  step: RequestStep,
  fetchImpl: AgwFetch,
  signal: AbortSignal,
  maxRetries: number,
  maxResponseBytes: number,
): Promise<Record<string, unknown>> => {
  for (const [retry] of Array.from({ length: maxRetries + 1 }).entries()) {
    const response = await tryFetch(step, fetchImpl, signal);
    if (response?.status === step.expectedStatus) {
      return parseJsonObject(
        await readCappedBody(response, {
          maxBytes: maxResponseBytes,
          signal,
          abortError: () => new AgwError(AGW_ERR.deadline),
          overflowError: () => new AgwError(AGW_ERR.responseOverflow),
        }),
        step.httpError,
      );
    }
    if (response !== undefined && !isRetryable(response.status)) {
      throw new AgwError(statusCode(response.status, step));
    }
    if (retry === maxRetries) {
      throw new AgwError(failureCode(response, step));
    }
    await sleep(RETRY_BASE_MS * 2 ** retry, signal);
  }
  throw new AgwError(step.httpError);
};
