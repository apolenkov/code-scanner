// Errors of the stdout/stderr streams (spec cli-contract, exit codes).

import { isStopRequested } from "../exit-code/exit-codes.js";

/** A reader that closes the pipe (`| head`) surfaces as EPIPE on the next
 * write: a normal end of output, not a crash. Once a stop signal arrived,
 * the terminal or pipe is usually the reason (closed session): output is
 * dropped and the graceful stop is left to finish with its 128+N code,
 * never a clean 0 or a crash with 1. */
export const onOutputError = (error: NodeJS.ErrnoException, exit: (code: number) => void): void => {
  if (isStopRequested()) return;
  if (error.code !== "EPIPE") throw error;
  exit(0);
};
