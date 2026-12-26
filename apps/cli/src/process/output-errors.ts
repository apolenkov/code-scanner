// Output failures must not interrupt report writing or leave the history lease open.
import { EXIT_ERROR, isStopRequested } from "../exit-code/exit-codes.js";

export const onOutputError = (
  _error: NodeJS.ErrnoException,
  record: (code: number) => void,
): void => {
  if (!isStopRequested()) record(EXIT_ERROR);
};
