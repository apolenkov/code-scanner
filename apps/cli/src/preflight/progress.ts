// Progress renderer (spec cli-contract-run "Observability"): stdout gets a
// single overwritten status line on a TTY and phase lines only when piped
// — progress must never interleave with the final summary and must never
// carry file content (paths are fine, excerpts are not).

import type { ScanPhase, ScanProgress } from "@codescan/core";

import { createStateCell } from "../scan-command/state-cell.js";

interface ProgressPrinter {
  readonly onProgress: (progress: ScanProgress) => void;
  readonly close: () => void;
}

const CARRIAGE_RETURN = "\r";
const CLEAR_LINE = "\u001B[K";
const PERIODIC_EVERY = 25;

const streamCounts = (progress: ScanProgress): string =>
  Object.entries(progress.perStream)
    .map(([id, c]) => `${id}:${String(c.checked)}/${String(c.skipped)}/${String(c.errors)}`)
    .join(" ");

const phaseLine = (progress: ScanProgress): string => {
  switch (progress.phase) {
    case "discover":
      return "[discover] listing git-tracked files";
    case "read":
      return "[read] decoding + hashing";
    case "fuse":
      return "[fuse] merging findings";
    case "done":
      return `[done] ${String(progress.done)}/${String(progress.total)} ${progress.total === 1 ? "group" : "groups"}`;
    case "scan":
      return "";
  }
};

interface PrinterState {
  readonly lastPeriodicDone: number;
  readonly lastPhase: ScanPhase | "";
}

/** TTY rendering: the scan phase is one self-overwriting status line. */
const renderTtyProgress = (
  write: (chunk: string) => void,
  progress: ScanProgress,
  state: PrinterState,
): PrinterState => {
  if (progress.phase === "scan") {
    write(
      `${CARRIAGE_RETURN}${CLEAR_LINE}[scan] ${String(progress.done)}/${String(progress.total)}` +
        ` ${streamCounts(progress)}`,
    );
    return state;
  }
  write(`${CARRIAGE_RETURN}${CLEAR_LINE}${phaseLine(progress)}\n`);
  return { ...state, lastPhase: progress.phase };
};

/** Non-TTY rendering (CI/pipe): phase transitions plus a periodic count
 * every PERIODIC_EVERY groups — log-friendly, no control codes. */
const renderPipedProgress = (
  write: (chunk: string) => void,
  progress: ScanProgress,
  state: PrinterState,
): PrinterState => {
  if (progress.phase === "scan") {
    if (
      progress.done !== progress.total &&
      progress.done - state.lastPeriodicDone >= PERIODIC_EVERY
    ) {
      write(`[scan] ${String(progress.done)}/${String(progress.total)}\n`);
      return { ...state, lastPeriodicDone: progress.done };
    }
    return state;
  }
  if (progress.phase !== state.lastPhase) {
    write(`${phaseLine(progress)}\n`);
    return { ...state, lastPhase: progress.phase };
  }
  return state;
};

/**
 * Prints scan progress. TTY: one self-overwriting status line during the
 * scan phase. Non-TTY (CI/pipe): phase transitions and a periodic count
 * every PERIODIC_EVERY groups — log-friendly, no control codes.
 */
export const createProgressPrinter = (
  write: (chunk: string) => void,
  isTty: boolean,
): ProgressPrinter => {
  const state = createStateCell<PrinterState>({ lastPeriodicDone: -1, lastPhase: "" });
  const onProgress = (progress: ScanProgress): void => {
    const current = state.get();
    state.set(
      isTty
        ? renderTtyProgress(write, progress, current)
        : renderPipedProgress(write, progress, current),
    );
  };

  return {
    onProgress,
    close: () => {
      // Leave the last overwritten line behind on a TTY.
      if (isTty) {
        write("\n");
      }
    },
  };
};
