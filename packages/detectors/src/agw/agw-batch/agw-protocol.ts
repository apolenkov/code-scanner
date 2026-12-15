// AGW wire shapes (spec detector-remote-agw "Async AGW contract"): request
// step descriptors for requestWithRetry and response body parsers. Split
// from agw.client.ts to keep the client file within max-lines — pure data
// shaping, no I/O of its own.

import type { AgwEntity } from "../agw-transport/agw.client.js";
import { AGW_ERR, agwError } from "../agw-transport/agw.errors.js";
import type { RequestStep } from "../agw-transport/agw-transport.js";
import { isRecord } from "../agw-transport/agw-transport.js";

// Doc v1.0 names the pending status PENDING; production emits CREATED.
const POLL_PENDING_STATUSES = new Set(["CREATED", "PENDING", "PROCESSING"]);
// Manual verification (Swagger: GET/POST /verify). The scanner sends no
// verificationMode and never waits for a human decision: any of these ends
// the chunk at once — polling on would only run into agw-poll-exhausted.
const VERIFICATION_STATUSES = new Set([
  "PENDING_VERIFICATION",
  "VERIFICATION_IN_PROGRESS",
  "REJECTED",
  "VERIFICATION_FAILED",
]);

export const submitStep = (
  base: string,
  authHeaders: Record<string, string>,
  text: string,
): RequestStep => ({
  url: `${base}/anonymize`,
  init: {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      options: { returnAnonymizedMapping: true },
    }),
  } satisfies RequestInit,
  httpError: AGW_ERR.submitHttp,
  rejectedError: AGW_ERR.submitRejected,
  expectedStatus: 202,
});

export const mappingStep = (
  base: string,
  threadId: string,
  authHeaders: Record<string, string>,
): RequestStep => ({
  url: `${base}/threads/${encodeURIComponent(threadId)}/mapping`,
  init: { method: "GET", headers: authHeaders } satisfies RequestInit,
  httpError: AGW_ERR.mappingHttp,
  expectedStatus: 200,
});

export const parseSubmit = (
  submit: Record<string, unknown>,
): { threadId: string; taskId: string } => {
  const { threadId, taskId } = submit;
  if (
    (submit.status !== "CREATED" && submit.status !== "PENDING") ||
    typeof threadId !== "string" ||
    threadId.length === 0 ||
    typeof taskId !== "string" ||
    taskId.length === 0
  ) {
    throw agwError(AGW_ERR.submitMalformed);
  }
  return { threadId, taskId };
};

/** COMPLETED response → anonymizedText; scores:null and summary:[] are valid. */
const parseCompleted = (poll: Record<string, unknown>): string => {
  const { anonymizedText } = poll;
  if (typeof anonymizedText !== "string") {
    throw agwError(AGW_ERR.completedMalformed);
  }
  return anonymizedText;
};

type PollOutcome =
  { readonly done: true; readonly anonymizedText: string } | { readonly done: false };

/** Poll response → done+text | pending | throw on status. */
export const classifyPoll = (poll: Record<string, unknown>): PollOutcome => {
  if (typeof poll.status !== "string") {
    throw agwError(AGW_ERR.pollMalformed);
  }
  if (poll.status === "COMPLETED") {
    return { done: true, anonymizedText: parseCompleted(poll) };
  }
  if (poll.status === "FAILED") {
    throw agwError(AGW_ERR.pollFailed);
  }
  if (VERIFICATION_STATUSES.has(poll.status)) {
    throw agwError(AGW_ERR.verificationRequired);
  }
  if (!POLL_PENDING_STATUSES.has(poll.status)) {
    throw agwError(AGW_ERR.pollUnknownStatus);
  }
  return { done: false };
};

/** Mapping response → entity array; `file:null`/absent is ok. */
export const parseMapping = (body: Record<string, unknown>): readonly AgwEntity[] => {
  const { text } = body;
  if (!Array.isArray(text)) {
    throw agwError(AGW_ERR.mappingMalformed);
  }
  return text.map((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.original !== "string" ||
      typeof entry.placeholder !== "string" ||
      typeof entry.type !== "string"
    ) {
      throw agwError(AGW_ERR.mappingMalformed);
    }
    return {
      original: entry.original,
      placeholder: entry.placeholder,
      type: entry.type,
    };
  });
};
