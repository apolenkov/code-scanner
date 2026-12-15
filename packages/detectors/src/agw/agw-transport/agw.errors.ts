// AGW adapter error codes — single source for client and transport
// (no-duplicate-string: literals live only here).

export const AGW_ERR = {
  invalidConfig: "agw-invalid-config",
  missingApiKey: "agw-missing-api-key",
  missingUserId: "agw-missing-user-id",
  invalidBaseUrl: "agw-invalid-base-url",
  deadline: "agw-deadline",
  fetchFailed: "agw-fetch-failed",
  /** 401/403 on any step — the key or user id is wrong or lacks access. */
  auth: "agw-auth",
  /** 429 after the retry budget — the service keeps throttling. */
  rateLimited: "agw-rate-limited",
  /** 5xx after the retry budget. */
  serverError: "agw-server-error",
  /** 400/413 on submit — the service refused the text itself. */
  submitRejected: "agw-submit-rejected",
  submitHttp: "agw-submit-http",
  submitMalformed: "agw-submit-malformed",
  mappingHttp: "agw-mapping-http",
  mappingMalformed: "agw-mapping-malformed",
  /** Response body exceeded the byte cap — wire output never ingested whole. */
  responseOverflow: "agw-response-overflow",
  pollHttp: "agw-poll-http",
  pollMalformed: "agw-poll-malformed",
  pollFailed: "agw-poll-failed",
  pollUnknownStatus: "agw-poll-unknown-status",
  /** A verification status on poll — the key requires manual
   * verification, which the scanner never passes. */
  verificationRequired: "agw-verification-required",
  pollExhausted: "agw-poll-exhausted",
  completedMalformed: "agw-completed-malformed",
  /** A non-AgwError escaped the detector's own code — an internal bug or
   * an unexpected runtime failure, never a transport/HTTP outcome. */
  internal: "agw-internal",
} as const;

export const AGW_ERROR_CODES = Object.values(AGW_ERR);

export type AgwErrorCode = (typeof AGW_ERR)[keyof typeof AGW_ERR];

export interface AgwError extends Error {
  readonly code: AgwErrorCode;
}

const AGW_ERROR_CODE_SET: ReadonlySet<string> = new Set(AGW_ERROR_CODES);

export const agwError = (code: AgwErrorCode): AgwError =>
  Object.assign(new Error(code), { name: "AgwError", code });

/** Class-free `instanceof AgwError` target: matches errors made by agwError. */
export const AgwError = {
  [Symbol.hasInstance]: (value: unknown): value is AgwError => {
    if (!(value instanceof Error) || value.name !== "AgwError") {
      return false;
    }
    const code: unknown = (value as { readonly code?: unknown }).code;
    return typeof code === "string" && AGW_ERROR_CODE_SET.has(code);
  },
};
