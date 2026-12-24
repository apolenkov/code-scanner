import type { ApiError } from "../../api/http-api/http-api.js";

/** Where a context request was aimed: used for actionable error copy. */
export interface ContextWhere {
  readonly path: string;
  readonly line: number;
  readonly headSha: string;
}

interface ContextErrorCopy {
  readonly headline: string;
  readonly refused: boolean;
  readonly retryable: boolean;
}

type CopyBuilder = (where: ContextWhere) => ContextErrorCopy;

const at = (where: ContextWhere): string => `${where.path}:${String(where.line)}`;

const refused: CopyBuilder = (where) => ({
  headline: `Not shown: key and credential files are never displayed here. Open it locally at ${at(where)}`,
  refused: true,
  retryable: false,
});

const mismatch: CopyBuilder = (where) => ({
  headline: `The file at commit ${where.headSha} differs from what was scanned. Rescan to refresh`,
  refused: false,
  retryable: false,
});

const missing: CopyBuilder = (where) => ({
  headline: `This file is not in scan commit ${where.headSha} (deleted or untracked)`,
  refused: false,
  retryable: false,
});

const tooLarge: CopyBuilder = (where) => ({
  headline: `File is over 1 MB. Open it in your editor at L${String(where.line)}`,
  refused: false,
  retryable: false,
});

const binary: CopyBuilder = () => ({
  headline: "Binary file, no text to show",
  refused: false,
  retryable: false,
});

const busy: CopyBuilder = () => ({
  headline: "Context is temporarily unavailable. Try again",
  refused: false,
  retryable: true,
});

const limited: CopyBuilder = () => ({
  headline: "Too many requests. Wait a minute and try again",
  refused: false,
  retryable: false,
});

const authOff: CopyBuilder = () => ({
  headline: "Context is off: the dashboard runs with --no-auth. Restart without it.",
  refused: false,
  retryable: false,
});

const fallback: CopyBuilder = (where) => ({
  headline: `Context could not be loaded for ${at(where)}. Try again later`,
  refused: false,
  retryable: false,
});

/** English error copy per context code, each with a next step. */
const COPIES: Readonly<Record<string, CopyBuilder>> = {
  "context-refused": refused,
  "context-mismatch": mismatch,
  "not-found": missing,
  "context-too-large": tooLarge,
  "context-binary": binary,
  "context-busy": busy,
  "context-unavailable": busy,
  "rate-limited": limited,
  "auth-required": authOff,
};

export const contextErrorCopy = (error: ApiError, where: ContextWhere): ContextErrorCopy =>
  (COPIES[error.code] ?? fallback)(where);
