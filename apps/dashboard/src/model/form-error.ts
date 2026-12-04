import { ApiError } from "../api/http-api.js";

/** A submit error; `field` ties it to the input that caused it, `code`
 * preserves the server envelope code for errors with custom rendering
 * (e.g. a busy run slot that links to the active scan), `issues` lists
 * preflight problems for the honest start error. */
export interface FormError {
  readonly message: string;
  readonly field: "targetDir" | null;
  readonly code?: string;
  readonly issues?: readonly string[];
}

export const serverErrorCode = (error: unknown): string | undefined =>
  error instanceof ApiError ? error.code : undefined;

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const issuesOf = (details: unknown): readonly string[] | undefined => {
  if (typeof details !== "object" || details === null) return undefined;
  const issues = (details as { issues?: unknown }).issues;
  return isStringList(issues) ? issues : undefined;
};

export const serverErrorIssues = (
  error: unknown,
): readonly string[] | undefined =>
  error instanceof ApiError ? issuesOf(error.details) : undefined;

export const serverErrorField = (error: unknown): FormError["field"] =>
  error instanceof ApiError &&
  typeof error.details === "object" &&
  error.details !== null &&
  (error.details as { field?: unknown }).field === "targetDir"
    ? "targetDir"
    : null;
