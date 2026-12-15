// Operator-facing text for a failed central-history open (spec
// cli-contract-run): says WHERE (the database that also holds the run lock),
// WHY (the sanitized underlying error) and WHAT TO DO. Exit code stays 2.

import { DEFAULT_LOCK_STALE_MS } from "@codescan/history";

import { isCentralHistoryError } from "./lease.js";

const MS_PER_SECOND = 1000;
const HINT = "set CODESCAN_HISTORY_PATH to use another history file";

export const centralFailureMessage = (error: unknown, historyPath: string): string => {
  if (isCentralHistoryError(error) && error.reason === "busy") {
    const seconds = Math.round(DEFAULT_LOCK_STALE_MS / MS_PER_SECOND);
    return (
      `error: another scan is running (run lock in ${historyPath})\n` +
      `  wait for it to finish; if it was killed, the lock expires in about ${String(seconds)} s. ` +
      `To scan in parallel, ${HINT}\n`
    );
  }
  const detail = isCentralHistoryError(error) ? error.detail : undefined;
  return (
    `error: central history is unavailable: ${historyPath}\n` +
    `  reason: ${detail ?? "unknown"}\n` +
    `  check that the directory exists and is writable, or ${HINT}\n`
  );
};
