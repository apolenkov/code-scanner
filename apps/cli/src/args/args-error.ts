/** Usage/flag error — message names the offending flag; main() maps it to
 * usage on stderr and exit 2. Its own module so the flag parser, the gate
 * rules and the arg contract can share it without an import cycle. */
import { defineErrorType } from "./error-type.js";

export interface ArgsError extends Error {
  readonly name: "ArgsError";
}

export const ArgsError = defineErrorType<[message: string], ArgsError>(
  "ArgsError",
  ([message], make) => make(message),
);

export const isArgsError = (error: unknown): error is ArgsError =>
  error instanceof Error && error.name === "ArgsError";
