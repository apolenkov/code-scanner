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

// The portable report carries a code but no stream states. Both views
// therefore name the subject from the code, even if several tools failed.
const SUBJECTS: ReadonlyMap<string, string> = new Map([
  ["agw", "Anonymization gateway"],
  ["pi", "Pi"],
  ["oss-gitleaks", "Gitleaks"],
  ["oss-fio", "FIO"],
  ["oss", "OSS"],
  ["custom", "The custom tool"],
  ["detector", "A detector"],
]);

export const errorSubject = (code: string): string => {
  const [family = "", tool = ""] = code.split("-");
  return SUBJECTS.get(`${family}-${tool}`) ?? SUBJECTS.get(family) ?? "The scanner";
};

export const errorSentence = (code: string): string => {
  const subject = errorSubject(code);
  const { what, why, fix } = errorWordsFor(code);
  return `${subject} ${what} — ${why}. ${fix}`;
};
