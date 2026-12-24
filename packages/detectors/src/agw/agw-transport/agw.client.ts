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

import {
  classifyPoll,
  mappingStep,
  parseMapping,
  parseSubmit,
  submitStep,
} from "../agw-payload/agw-protocol.js";
import { AGW_ERR, AgwError, agwError } from "./agw.errors.js";
import type { RequestStep, RequestWithRetryInput } from "./agw-transport.js";
import { isRecord, requestWithRetry, sleep } from "./agw-transport.js";

/** Env variable holding the AGW base URL (no default: the adapter is off
 * until the operator points it at a service). */
export const AGW_BASE_URL_ENV = "AGW_BASE_URL";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

const hasCleanShape = (trimmed: string): boolean =>
  trimmed !== "" && !trimmed.endsWith("/") && !trimmed.includes("?") && !trimmed.includes("#");

const hasCleanAuth = (parsed: URL): boolean =>
  parsed.username === "" && parsed.password === "" && parsed.search === "" && parsed.hash === "";

const hasAllowedScheme = (parsed: URL): boolean =>
  parsed.protocol === "https:" ||
  (LOOPBACK_HOSTS.has(parsed.hostname) && parsed.protocol === "http:");

/** Normalized base URL (one trailing slash trimmed) or undefined when the
 * value is unusable: https required outside loopback, no userinfo, query
 * or fragment. The URL is operator-trusted env, never repo content. */
export const validateAgwBaseUrl = (raw: unknown): string | undefined => {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (!hasCleanShape(trimmed)) return undefined;
  const parsed = URL.parse(trimmed);
  return parsed !== null && hasCleanAuth(parsed) && hasAllowedScheme(parsed) ? trimmed : undefined;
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
  /** Optional caller stop signal joining the internal deadline. */
  readonly signal?: AbortSignal;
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
    throw agwError(AGW_ERR.invalidBaseUrl);
  }
  const valid = validateAgwBaseUrl(raw);
  if (valid === undefined) {
    throw agwError(AGW_ERR.invalidBaseUrl);
  }
  return valid;
};

const assertConfig = (config: AgwConfig): void => {
  if (!isRecord(config)) {
    throw agwError(AGW_ERR.invalidConfig);
  }
  if (config.apiKey.trim() === "") {
    throw agwError(AGW_ERR.missingApiKey);
  }
  if (config.userId.trim() === "") {
    throw agwError(AGW_ERR.missingUserId);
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
    throw agwError(AGW_ERR.invalidConfig);
  }
};

interface AnonymizeHttp {
  readonly fetchImpl: AgwFetch;
  readonly signal: AbortSignal;
  readonly maxRetries: number;
  readonly maxResponseBytes: number;
}

const httpRequest = (step: RequestStep, http: AnonymizeHttp): RequestWithRetryInput => ({
  step,
  fetchImpl: http.fetchImpl,
  signal: http.signal,
  maxRetries: http.maxRetries,
  maxResponseBytes: http.maxResponseBytes,
});

interface PollTarget {
  readonly url: string;
  readonly authHeaders: Record<string, string>;
  readonly config: AgwConfig;
  readonly http: AnonymizeHttp;
}

const pollOnce = (target: PollTarget): Promise<Record<string, unknown>> =>
  requestWithRetry(
    httpRequest(
      {
        url: target.url,
        init: { method: "GET", headers: target.authHeaders },
        httpError: AGW_ERR.pollHttp,
        expectedStatus: 200,
      },
      target.http,
    ),
  );

const pollLoop = async (target: PollTarget, attempt: number): Promise<string> => {
  const outcome = classifyPoll(await pollOnce(target));
  if (outcome.done) {
    return outcome.anonymizedText;
  }
  if (attempt + 1 >= target.config.maxPolls) {
    throw agwError(AGW_ERR.pollExhausted);
  }
  await sleep(target.config.pollIntervalMs, target.http.signal);
  return pollLoop(target, attempt + 1);
};

const pollUntilCompleted = (target: PollTarget): Promise<string> => pollLoop(target, 0);

interface AnonymizeRun {
  readonly text: string;
  readonly base: string;
  readonly config: AgwConfig;
  readonly http: AnonymizeHttp;
}

const runAnonymize = async ({ text, base, config, http }: AnonymizeRun): Promise<AgwCompleted> => {
  const authHeaders = {
    "X-Api-Key": config.apiKey,
    "X-User-Id": config.userId,
  };
  const submit = await requestWithRetry(httpRequest(submitStep(base, authHeaders, text), http));
  const { threadId, taskId } = parseSubmit(submit);
  const anonymizedText = await pollUntilCompleted({
    url: `${base}/anonymize?threadId=${encodeURIComponent(threadId)}&taskId=${encodeURIComponent(taskId)}`,
    authHeaders,
    config,
    http,
  });
  const mappingBody = await requestWithRetry(
    httpRequest(mappingStep(base, threadId, authHeaders), http),
  );
  return {
    status: "COMPLETED",
    anonymizedText,
    entities: parseMapping(mappingBody),
  };
};

interface EvaluationSignal {
  readonly signal: AbortSignal;
  readonly clear: () => void;
}

const deadlineSignal = (deadlineMs: number, outerSignal?: AbortSignal): EvaluationSignal => {
  const controller = new AbortController();
  const deadlineTimer = setTimeout(() => {
    controller.abort();
  }, deadlineMs);
  deadlineTimer.unref();
  // The caller's stop signal joins the internal deadline: whichever fires
  // first aborts in-flight HTTP (a scan stop must reach the wire, not
  // only gate the next chunk). AbortSignal.any is available on Node ≥20.3.
  const signal =
    outerSignal === undefined
      ? controller.signal
      : AbortSignal.any([outerSignal, controller.signal]);
  return {
    signal,
    clear: () => {
      clearTimeout(deadlineTimer);
    },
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
): Promise<AgwCompleted> => {
  assertConfig(config);
  const base = normalizeBaseUrl(config.baseUrl);
  const deadline = deadlineSignal(config.deadlineMs, config.signal);
  try {
    return await runAnonymize({
      text,
      base,
      config,
      http: {
        fetchImpl,
        signal: deadline.signal,
        maxRetries: config.maxRetries ?? DEFAULT_MAX_RETRIES,
        maxResponseBytes: config.maxResponseBytes ?? AGW_MAX_RESPONSE_BYTES,
      },
    });
  } catch (error) {
    if (error instanceof AgwError) {
      throw error;
    }
    throw agwError(deadline.signal.aborted ? AGW_ERR.deadline : AGW_ERR.fetchFailed);
  } finally {
    deadline.clear();
  }
};
