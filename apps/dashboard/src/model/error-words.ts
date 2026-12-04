/** Plain words for every safe diagnostic code (mirrors the core
 * allowlist in `packages/core/src/application/safe-diagnostic-codes.ts`,
 * which is not exported — drift surfaces in `error-words.test.ts`).
 * Unknown codes fall back to safe text, never to adapter wording. */

export type ErrorScope = "setup" | "transient" | "file" | "internal";

import { ERROR_TABLE } from "./error-words-table.js";

export interface ErrorWords {
  readonly what: string;
  readonly why: string;
  readonly fix: string;
  readonly scope: ErrorScope;
}

/** True for allowlist codes; anything else gets the safe fallback.
 * @testOnly exported for the allowlist-coverage test; production reads
 * through `errorWordsFor`. */
export const hasErrorWords = (code: string): boolean =>
  Object.hasOwn(ERROR_TABLE, code);

/** Plain words for a diagnostic code; unknown codes name only the code. */
export const errorWordsFor = (code: string): ErrorWords => {
  const entry = ERROR_TABLE[code];
  if (entry === undefined) {
    return {
      what: `check failed (${code})`,
      why: "the tool reported an unknown problem",
      fix: "Rerun the scan; if it repeats, report the code.",
      scope: "internal",
    };
  }
  const [what, why, fix, scope] = entry;
  return { what, why, fix, scope };
};

/** True when the code reads on the stream: `<stream>-…` codes, plus the
 * shared `file-*`/`detector-*` families which blame any stream. */
export const errorCodeMatchesStream = (code: string, stream: string): boolean =>
  code.startsWith(`${stream}-`) ||
  code.startsWith("file-") ||
  code.startsWith("detector-");

/** Stream a file error blames: the code's own stream wins over the
 * first error, so one code on two failed streams reads once. */
export const errorStreamOf = (
  streams: Readonly<Record<string, string>>,
  errorCode: string | undefined,
): string => {
  if (errorCode !== undefined) {
    for (const [stream, state] of Object.entries(streams)) {
      if (state === "error" && errorCodeMatchesStream(errorCode, stream)) {
        return stream;
      }
    }
  }
  for (const [stream, state] of Object.entries(streams)) {
    if (state === "error") {
      return stream;
    }
  }
  return "tool";
};
