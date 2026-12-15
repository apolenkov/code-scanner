// Custom-detector error and diagnostic codes — single source for the
// config validator, both transports and the detector (house style:
// agw.errors.ts — literals live only here).

/** Stable error codes — transport/config failures surface as
 * DetectorResult.error with one of these. */
export const CUSTOM_ERR = {
  /** Config record fails strict validation (message names the key). */
  invalidConfig: "custom-invalid-config",
  /** headersEnv references an env var that is not set — preflight error. */
  missingEnv: "custom-missing-env",
  /** Deadline exceeded / external abort (SIGTERM→SIGKILL for command). */
  timeout: "custom-timeout",
  /** spawn() itself failed (binary missing, EACCES). */
  spawnFailed: "custom-spawn-failed",
  /** Child exited with a non-zero code. */
  exit: "custom-exit",
  /** stdout+stderr exceeded the byte cap — child killed. */
  outputOverflow: "custom-output-overflow",
  /** HTTP step failed: non-2xx after retries or a fetch rejection. */
  httpFailed: "custom-http-failed",
  /** Response body exceeded the byte cap. */
  responseOverflow: "custom-response-overflow",
  /** Body is not the {entities:[...]} wire shape. */
  responseMalformed: "custom-response-malformed",
  /** Last resort for non-CustomError throws inside scan(). */
  unexpected: "custom-unexpected",
} as const;

export const CUSTOM_ERROR_CODES = Object.values(CUSTOM_ERR);

export type CustomErrorCode = (typeof CUSTOM_ERR)[keyof typeof CUSTOM_ERR];

export interface CustomError extends Error {
  readonly code: CustomErrorCode;
}

const CUSTOM_ERROR_CODE_SET: ReadonlySet<string> = new Set(CUSTOM_ERROR_CODES);

export const customError = (code: CustomErrorCode, message?: string): CustomError =>
  Object.assign(new Error(message === undefined ? code : `${code}: ${message}`), {
    name: "CustomError",
    code,
  });

export const CustomError = {
  [Symbol.hasInstance]: (value: unknown): value is CustomError => {
    if (!(value instanceof Error) || value.name !== "CustomError") {
      return false;
    }
    const code: unknown = (value as { readonly code?: unknown }).code;
    return typeof code === "string" && CUSTOM_ERROR_CODE_SET.has(code);
  },
};

/** Non-fatal per-file diagnostics — part of an "ok" result; the finding
 * is dropped or degraded but the file is not an error. */
export const CUSTOM_DIAG = {
  /** A command wire excerpt was not found verbatim in the file. */
  excerptDropped: "custom-excerpt-dropped",
  /** An http entity type has no kindMap key and no "*" fallback. */
  kindUnmapped: "custom-kind-unmapped",
  /** A JSONL stdout line is not a valid {kind, excerpt, ...} verdict. */
  lineInvalid: "custom-line-invalid",
  /** An http entity entry fails the {type, original, start?, end?} shape. */
  entityInvalid: "custom-entity-invalid",
} as const;

export type CustomDiagnosticCode = (typeof CUSTOM_DIAG)[keyof typeof CUSTOM_DIAG];
