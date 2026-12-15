// Dashboard post-pass retries use CODE_SCANNER_RETRY_ATTEMPTS.

/** @testOnly Retry budget contour.
 * Default retry rounds after the main pass. */
export const DEFAULT_RETRY_ATTEMPTS = 2;

/** @testOnly Retry budget contour.
 * Upper bound for retry rounds. */
export const MAX_RETRY_ATTEMPTS = 5;

const ENV_NAME = "CODE_SCANNER_RETRY_ATTEMPTS";

/** Parses the retry budget: a plain decimal integer, clamped to the
 * maximum; `0` disables the retry. Missing, blank or malformed values
 * fall back to the default with exactly one warning. */
export const parseRetryAttempts = (
  raw: string | undefined,
  warn?: (line: string) => void,
): number => {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_RETRY_ATTEMPTS;
  }
  const text = raw.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 0) {
    warn?.(
      `warning: ${ENV_NAME}=${JSON.stringify(text)} is invalid, ` +
        `using ${String(DEFAULT_RETRY_ATTEMPTS)}`,
    );
    return DEFAULT_RETRY_ATTEMPTS;
  }
  if (parsed > MAX_RETRY_ATTEMPTS) {
    warn?.(
      `warning: ${ENV_NAME}=${JSON.stringify(text)} exceeds the maximum, ` +
        `using ${String(MAX_RETRY_ATTEMPTS)}`,
    );
    return MAX_RETRY_ATTEMPTS;
  }
  return parsed;
};
