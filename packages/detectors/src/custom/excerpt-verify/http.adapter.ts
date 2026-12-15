// HTTP transport for a custom detector (spec detector-custom):
// POST {path, text} → {entities:[{type, original, start?, end?}]}.
// House mechanics inherited from agw-transport/agw.client: redirect:"error",
// bounded retries on 429/5xx inside a shared deadline, injected fetch —
// plus a streaming response cap so a runaway body cannot exhaust memory.

import { setTimeout as delay } from "node:timers/promises";

import { readCappedBody } from "../../shared/http-body.js";
import { CUSTOM_ERR, CustomError, customError } from "../command-jsonl/custom.errors.js";

export type CustomFetch = typeof fetch;

/** One wire entity — position fields are optional and verified. */
export interface CustomHttpEntity {
  readonly type: string;
  readonly original: string;
  readonly start?: number;
  readonly end?: number;
}

export interface CustomHttpResult {
  readonly entities: readonly CustomHttpEntity[];
  /** Entries that failed the {type, original, start?, end?} shape. */
  readonly invalidEntities: number;
}

export interface CustomHttpOptions {
  readonly endpoint: string;
  /** Resolved request headers (secrets already materialized from env). */
  readonly headers: Readonly<Record<string, string>>;
  /** Shared deadline for the request including retries. */
  readonly timeoutMs: number;
  /** Retries of the POST on 429/5xx (default CUSTOM_HTTP_MAX_RETRIES). */
  readonly maxRetries?: number;
  /** Response body cap in bytes. */
  readonly maxResponseBytes?: number;
}

const RETRY_BASE_MS = 250;
const HTTP_OK = 200;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;
const KIB = 1024;
const MIB = KIB * KIB;
const RESPONSE_MIB = 4;

const CUSTOM_HTTP_MAX_RETRIES = 2;
const CUSTOM_HTTP_MAX_RESPONSE_BYTES = RESPONSE_MIB * MIB;

const isRetryable = (status: number): boolean =>
  status === HTTP_TOO_MANY_REQUESTS || status >= HTTP_SERVER_ERROR_MIN;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const ENTITY_KEYS = new Set(["type", "original", "start", "end"]);

const isOptionalOffset = (value: unknown): value is number | undefined =>
  value === undefined || (typeof value === "number" && Number.isInteger(value));

const toEntity = (value: unknown): CustomHttpEntity | undefined => {
  if (!isRecord(value) || !Object.keys(value).every((key) => ENTITY_KEYS.has(key))) {
    return undefined;
  }
  const { type, original, start, end } = value;
  if (
    typeof type !== "string" ||
    typeof original !== "string" ||
    original.length === 0 ||
    !isOptionalOffset(start) ||
    !isOptionalOffset(end)
  ) {
    return undefined;
  }
  return {
    type,
    original,
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end }),
  };
};

/** Wire body → typed entities. Structural breakage (no entities array,
 * non-object body) is custom-response-malformed; a single malformed entry
 * is counted for the custom-entity-invalid diagnostic, not fatal. */
const parseCustomHttpBody = (body: unknown): CustomHttpResult => {
  if (!isRecord(body) || !Array.isArray(body.entities)) {
    throw customError(CUSTOM_ERR.responseMalformed, "response is not {entities:[...]}");
  }
  const list: readonly unknown[] = body.entities;
  const entities = list.flatMap((entry): CustomHttpEntity[] => {
    const parsed = toEntity(entry);
    return parsed === undefined ? [] : [parsed];
  });
  return {
    entities,
    invalidEntities: list.length - entities.length,
  };
};

/** Aborts `pending` when the shared signal fires — the deadline contract. */
const abortable = <T>(pending: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) {
    return Promise.reject(customError(CUSTOM_ERR.timeout, "aborted"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(customError(CUSTOM_ERR.timeout, "aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        reject(customError(signal.aborted ? CUSTOM_ERR.timeout : CUSTOM_ERR.httpFailed));
      },
    );
  });
};

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  delay(ms, undefined, { signal }).catch((error: unknown) => {
    if (signal.aborted) throw customError(CUSTOM_ERR.timeout, "aborted");
    throw error;
  });

const parseJsonBody = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw customError(CUSTOM_ERR.responseMalformed);
  }
};

/** One POST's inputs — an object so `path` and `text` (both strings) cannot
 * be swapped positionally. */
interface PostRequest {
  readonly options: CustomHttpOptions;
  readonly path: string;
  readonly text: string;
  readonly fetchImpl: CustomFetch;
  readonly signal: AbortSignal;
}

const postOnce = ({ options, path, text, fetchImpl, signal }: PostRequest): Promise<Response> => {
  // `abortable` rejects immediately on an already-aborted signal without
  // attaching a handler; a fetch that already rejected would then surface as
  // an unhandled rejection and terminate Node.
  const pending = fetchImpl(options.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
    body: JSON.stringify({ path, text }),
    redirect: "error",
    signal,
  });
  pending.catch(() => undefined);
  return abortable(pending, signal);
};

const postAttempt = async (
  request: PostRequest,
  attempts: number,
  attempt: number,
): Promise<Response> => {
  const response = await postOnce(request);
  if (response.status === HTTP_OK) {
    return response;
  }
  // Release every rejected response, including the final attempt.
  await response.body?.cancel().catch(() => undefined);
  if (attempt === attempts - 1 || !isRetryable(response.status)) {
    throw customError(CUSTOM_ERR.httpFailed, `endpoint answered ${String(response.status)}`);
  }
  await sleep(RETRY_BASE_MS * 2 ** attempt, request.signal);
  return postAttempt(request, attempts, attempt + 1);
};

/** POST {path, text} with bounded 429/5xx retries inside the deadline. */
const postWithRetry = (request: PostRequest, maxRetries: number): Promise<Response> =>
  postAttempt(request, Math.max(0, Math.floor(maxRetries)) + 1, 0);

/** Non-CustomError failures collapse onto the timeout/http-failed codes —
 * aborts (inner or outer signal) always read as timeout. */
const asCustomError = (
  error: unknown,
  innerAborted: boolean,
  signal?: AbortSignal,
): CustomError => {
  if (error instanceof CustomError) {
    return error;
  }
  if (innerAborted || signal?.aborted === true) {
    return customError(CUSTOM_ERR.timeout);
  }
  // The cause message is dropped on purpose: a transport error can echo the
  // endpoint URL (credentials, query token) into results and logs.
  return customError(CUSTOM_ERR.httpFailed);
};

export interface RunCustomHttpRequest {
  readonly path: string;
  readonly text: string;
  readonly options: CustomHttpOptions;
  readonly fetchImpl?: CustomFetch;
  readonly signal?: AbortSignal;
}

interface DeadlineLink {
  readonly controller: AbortController;
  readonly cleanup: () => void;
}

const linkDeadline = (timeoutMs: number, outer?: AbortSignal): DeadlineLink => {
  const controller = new AbortController();
  // unref: a deadline guard must not keep the process alive on its own.
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  deadline.unref();
  const linkOuter = (): void => controller.abort();
  outer?.addEventListener("abort", linkOuter, { once: true });
  return {
    controller,
    cleanup: () => {
      clearTimeout(deadline);
      outer?.removeEventListener("abort", linkOuter);
    },
  };
};

const fetchHttpBody = async (
  request: RunCustomHttpRequest,
  signal: AbortSignal,
): Promise<CustomHttpResult> => {
  const { options } = request;
  const response = await postWithRetry(
    {
      options,
      path: request.path,
      text: request.text,
      fetchImpl: request.fetchImpl ?? fetch,
      signal,
    },
    options.maxRetries ?? CUSTOM_HTTP_MAX_RETRIES,
  );
  const bodyText = await readCappedBody(response, {
    maxBytes: options.maxResponseBytes ?? CUSTOM_HTTP_MAX_RESPONSE_BYTES,
    signal,
    abortError: () => customError(CUSTOM_ERR.timeout, "aborted"),
    overflowError: () => customError(CUSTOM_ERR.responseOverflow),
  });
  return parseCustomHttpBody(parseJsonBody(bodyText));
};

/**
 * One POST to the endpoint: {path, text} → parsed entities. Bounded by the
 * timeoutMs deadline (also linked to the caller's abort signal). Rejects
 * CustomError only.
 */
export const runCustomHttp = async (request: RunCustomHttpRequest): Promise<CustomHttpResult> => {
  const deadline = linkDeadline(request.options.timeoutMs, request.signal);
  try {
    return await fetchHttpBody(request, deadline.controller.signal);
  } catch (error) {
    throw asCustomError(error, deadline.controller.signal.aborted, request.signal);
  } finally {
    deadline.cleanup();
  }
};

/**
 * headersEnv → request headers: each header name takes the value of the
 * env var it maps to. A missing env var is a typed custom-missing-env
 * naming the var — the spec's preflight error (exit 2).
 */
export const resolveRequestHeaders = (
  headersEnv: Readonly<Record<string, string>> | undefined,
  env: NodeJS.ProcessEnv,
  detectorId: string,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headersEnv ?? {}).map(([header, envName]) => {
      const value = env[envName];
      if (value === undefined) {
        throw customError(
          CUSTOM_ERR.missingEnv,
          `custom detector "${detectorId}": env var "${envName}" is not set`,
        );
      }
      return [header, value] as const;
    }),
  );
