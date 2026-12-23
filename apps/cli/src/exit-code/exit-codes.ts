// Process exit codes shared by the CLI commands (spec cli-contract).

import { createStateCell } from "../scan-command/state-cell.js";

export const EXIT_CLEAN = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_ERROR = 2;
/** The run completed without open findings, but at least one file could not
 * be checked or, under --fail-on-skip, was skipped (spec cli-contract
 * "exit codes"). */
export const EXIT_CHECK_ERRORS = 3;
/** Second stop signal while a command is still shutting down. */
export const EXIT_SIGNAL_FORCED = 130;
/** Signals that stop `scan` and `ui` gracefully; SIGHUP is a closed
 * terminal or ssh session, which must not skip the temp-dir cleanup. */
export const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** A first stop signal ended the scan early (128 + signal number). */
export const STOP_SIGNAL_EXIT = {
  SIGINT: 130,
  SIGTERM: 143,
  SIGHUP: 129,
} as const;

const stopRequested = createStateCell(false);

/** Set by the first stop signal of `scan` or `ui`; output errors after it
 * are dropped (see output-errors.ts). */
export const isStopRequested = (): boolean => stopRequested.get();

export const requestStop = (): void => {
  stopRequested.set(true);
};

/** @testOnly Test-only reset between cases. */
export const clearStopRequest = (): void => {
  stopRequested.set(false);
};
