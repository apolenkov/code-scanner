export type ErrorScope = "setup" | "transient" | "file" | "internal";

import { ERROR_TABLE } from "./error-words-table.js";

export interface ErrorWords {
  readonly what: string;
  readonly why: string;
  readonly fix: string;
  readonly scope: ErrorScope;
}

/** True for allowlist codes; anything else gets the safe fallback.
 */
export const hasErrorWords = (code: string): boolean => Object.hasOwn(ERROR_TABLE, code);

/** Plain words for a diagnostic code; unknown codes name only the code. */
export const errorWordsFor = (code: string): ErrorWords => {
  const entry = ERROR_TABLE[code];
  if (!hasErrorWords(code) || entry === undefined) {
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
