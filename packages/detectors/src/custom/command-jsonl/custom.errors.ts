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
  readonly name: "CustomError";
  readonly code: CustomErrorCode;
}

const customErrorPrototype = Object.create(Error.prototype, {
  name: { value: "CustomError" },
}) as CustomError;

const customErrorCtor = function (code: CustomErrorCode, message?: string): CustomError {
  const text = message === undefined ? code : `${code}: ${message}`;
  const error = Reflect.construct(Error, [text], customErrorCtor) as CustomError;
  Reflect.set(error, "code", code);
  return error;
};

Reflect.set(customErrorCtor, "prototype", customErrorPrototype);
Reflect.defineProperty(customErrorCtor, "name", { value: "CustomError" });
Reflect.defineProperty(customErrorPrototype, "constructor", {
  value: customErrorCtor,
  writable: true,
  configurable: true,
});

export const CustomError = customErrorCtor as unknown as {
  new (code: CustomErrorCode, message?: string): CustomError;
  (code: CustomErrorCode, message?: string): CustomError;
  readonly prototype: CustomError;
};

export const customError = (code: CustomErrorCode, message?: string): CustomError =>
  new CustomError(code, message);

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
