// AGW HTTP contract (spec detector-remote-agw "Async AGW contract"):
// POST /anonymize → poll GET /anonymize?threadId&taskId →
// GET /threads/{id}/mapping. Contract details (design D2):
//  - `scores:null`, `detectedEntitiesSummary:[]`, `file:null` — a VALID
//    COMPLETED (observed production behavior), not malformed;
//  - mapping preserves {original, placeholder, type} as an array — order
//    and repeated placeholders are not lost;
//  - 429/5xx are retried with backoff inside a shared deadline;
//  - redirect:"error" on every request; the base URL comes from AGW_BASE_URL
//    (trusted env, no built-in default) and is validated below.

import { AGW_ERR, AgwError } from "./agw.errors.js";
import {
  classifyPoll,
  mappingStep,
  parseMapping,
  parseSubmit,
  submitStep,
} from "./agw-protocol.js";
import { isRecord, requestWithRetry, sleep } from "./agw-transport.js";

/** Env variable holding the AGW base URL (no default: the adapter is off
 * until the operator points it at a service). */
export const AGW_BASE_URL_ENV = "AGW_BASE_URL";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "::1",
  "[::1]",
  "localhost",
]);

/** Normalized base URL (one trailing slash trimmed) or undefined when the
 * value is unusable: https required outside loopback, no userinfo, query
 * or fragment. The URL is operator-trusted env, never repo content. */
export const validateAgwBaseUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (trimmed === "" || trimmed.endsWith("/")) return undefined;
  // URL.search/hash read empty for a bare trailing "?" or "#", yet the
  // suffix appended later would land in the query/fragment.
  if (trimmed.includes("?") || trimmed.includes("#")) return undefined;
  const parsed = URL.parse(trimmed);
  if (parsed === null) return undefined;
  if (parsed.username !== "" || parsed.password !== "") return undefined;
  if (parsed.search !== "" || parsed.hash !== "") return undefined;
  const loopback = LOOPBACK_HOSTS.has(parsed.hostname);
  const schemeOk =
    parsed.protocol === "https:" || (loopback && parsed.protocol === "http:");
  return schemeOk ? trimmed : undefined;
};

export interface AgwConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly userId: string;
  /** Shared deadline across submit+polls+mapping. */
  readonly deadlineMs: number;
  readonly pollIntervalMs: number;
  readonly maxPolls: number;
  /** Max retries of a single HTTP step on 429/5xx (default 3). */
  readonly maxRetries?: number;
  /** Response body cap in bytes (default AGW_MAX_RESPONSE_BYTES). */
  readonly maxResponseBytes?: number;
}

/** A single mapping entity — order and duplicates are preserved. */
export interface AgwEntity {
  readonly original: string;
  readonly placeholder: string;
  readonly type: string;
}

export interface AgwCompleted {
  readonly status: "COMPLETED";
  readonly anonymizedText: string;
  /** Detection signal — NOT summary/scores, but this list (spec). */
  readonly entities: readonly AgwEntity[];
}

export type AgwFetch = typeof fetch;

const MAX_TIMER_MS = 2_147_483_647;
const DEFAULT_MAX_RETRIES = 3;
const KIB = 1024;
const MIB = KIB * KIB;
const RESPONSE_MIB = 16;
export const AGW_MAX_RESPONSE_BYTES = RESPONSE_MIB * MIB;

const normalizeBaseUrl = (raw: unknown): string => {
  if (typeof raw !== "string") {
    throw new AgwError(AGW_ERR.invalidBaseUrl);
  }
  const valid = validateAgwBaseUrl(raw);
  if (valid === undefined) {
    throw new AgwError(AGW_ERR.invalidBaseUrl);
  }
  return valid;
};

const assertConfig = (config: AgwConfig): void => {
  if (!isRecord(config)) {
    throw new AgwError(AGW_ERR.invalidConfig);
  }
  if (config.apiKey.trim() === "") {
    throw new AgwError(AGW_ERR.missingApiKey);
  }
  if (config.userId.trim() === "") {
    throw new AgwError(AGW_ERR.missingUserId);
  }
  if (
    !Number.isFinite(config.deadlineMs) ||
    config.deadlineMs <= 0 ||
    config.deadlineMs > MAX_TIMER_MS ||
    !Number.isInteger(config.maxPolls) ||
    config.maxPolls < 1 ||
    !Number.isFinite(config.pollIntervalMs) ||
    config.pollIntervalMs < 0 ||
    config.pollIntervalMs > MAX_TIMER_MS
  ) {
    throw new AgwError(AGW_ERR.invalidConfig);
  }
};

const pollUntilCompleted = async (
  pollUrl: string,
  authHeaders: Record<string, string>,
  config: AgwConfig,
  fetchImpl: AgwFetch,
  signal: AbortSignal,
  maxRetries: number,
  maxResponseBytes: number,
): Promise<string> => {
  for (const [attempt] of Array.from({ length: config.maxPolls }).entries()) {
    const poll = await requestWithRetry(
      {
        url: pollUrl,
        init: { method: "GET", headers: authHeaders },
        httpError: AGW_ERR.pollHttp,
        expectedStatus: 200,
      },
      fetchImpl,
      signal,
      maxRetries,
      maxResponseBytes,
    );
    const outcome = classifyPoll(poll);
    if (outcome.done) {
      return outcome.anonymizedText;
    }
    if (attempt + 1 < config.maxPolls) {
      await sleep(config.pollIntervalMs, signal);
    }
  }
  throw new AgwError(AGW_ERR.pollExhausted);
};

interface AnonymizeHttp {
  readonly fetchImpl: AgwFetch;
  readonly signal: AbortSignal;
  readonly maxRetries: number;
  readonly maxResponseBytes: number;
}

const runAnonymize = async (
  text: string,
  base: string,
  config: AgwConfig,
  http: AnonymizeHttp,
): Promise<AgwCompleted> => {
  const authHeaders = {
    "X-Api-Key": config.apiKey,
    "X-User-Id": config.userId,
  };
  const submit = await requestWithRetry(
    submitStep(base, authHeaders, text),
    http.fetchImpl,
    http.signal,
    http.maxRetries,
    http.maxResponseBytes,
  );
  const { threadId, taskId } = parseSubmit(submit);
  const anonymizedText = await pollUntilCompleted(
    `${base}/anonymize?threadId=${encodeURIComponent(threadId)}&taskId=${encodeURIComponent(taskId)}`,
    authHeaders,
    config,
    http.fetchImpl,
    http.signal,
    http.maxRetries,
    http.maxResponseBytes,
  );
  const mappingBody = await requestWithRetry(
    mappingStep(base, threadId, authHeaders),
    http.fetchImpl,
    http.signal,
    http.maxRetries,
    http.maxResponseBytes,
  );
  return {
    status: "COMPLETED",
    anonymizedText,
    entities: parseMapping(mappingBody),
  };
};

/**
 * Full anonymize cycle: submit → poll until COMPLETED → mapping.
 * Returns the mapping entities (the detection signal). Errors — AgwError
 * with a stable code.
 */
export const evaluateWithAgw = async (
  text: string,
  config: AgwConfig,
  fetchImpl: AgwFetch = fetch,
  outerSignal?: AbortSignal,
): Promise<AgwCompleted> => {
  assertConfig(config);
  const base = normalizeBaseUrl(config.baseUrl);
  const controller = new AbortController();
  const deadlineTimer = setTimeout(() => controller.abort(), config.deadlineMs);
  deadlineTimer.unref();
  // The caller's stop signal joins the internal deadline: whichever fires
  // first aborts in-flight HTTP (a scan stop must reach the wire, not
  // only gate the next chunk). AbortSignal.any is available on Node ≥20.3.
  const signal =
    outerSignal === undefined
      ? controller.signal
      : AbortSignal.any([outerSignal, controller.signal]);
  try {
    return await runAnonymize(text, base, config, {
      fetchImpl,
      signal,
      maxRetries: config.maxRetries ?? DEFAULT_MAX_RETRIES,
      maxResponseBytes: config.maxResponseBytes ?? AGW_MAX_RESPONSE_BYTES,
    });
  } catch (error) {
    if (error instanceof AgwError) {
      throw error;
    }
    if (signal.aborted) {
      throw new AgwError(AGW_ERR.deadline);
    }
    throw new AgwError(AGW_ERR.fetchFailed);
  } finally {
    clearTimeout(deadlineTimer);
  }
};
