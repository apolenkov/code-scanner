// Progress renderer (spec cli-contract-run "Observability"): stdout gets a
// single overwritten status line on a TTY and phase lines only when piped
// — progress must never interleave with the final summary and must never
// carry file content (paths are fine, excerpts are not).

import type { ScanPhase, ScanProgress } from "@codescan/core";

interface ProgressPrinter {
  readonly onProgress: (progress: ScanProgress) => void;
  readonly close: () => void;
}

const CARRIAGE_RETURN = "\r";
const CLEAR_LINE = "\u001B[K";
const PERIODIC_EVERY = 25;

const streamCounts = (progress: ScanProgress): string =>
  Object.entries(progress.perStream)
    .map(([id, c]) => `${id}:${c.checked}/${c.skipped}/${c.errors}`)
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
      return `[done] ${progress.done}/${progress.total} ${progress.total === 1 ? "group" : "groups"}`;
    case "scan":
      return "";
  }
};

interface PrinterState {
  lastPeriodicDone: number;
  lastPhase: ScanPhase | "";
}

/** TTY rendering: the scan phase is one self-overwriting status line. */
const renderTtyProgress = (
  write: (chunk: string) => void,
  progress: ScanProgress,
  state: PrinterState,
): void => {
  if (progress.phase === "scan") {
    write(
      `${CARRIAGE_RETURN}${CLEAR_LINE}[scan] ${progress.done}/${progress.total}` +
        ` ${streamCounts(progress)}`,
    );
    return;
  }
  write(`${CARRIAGE_RETURN}${CLEAR_LINE}${phaseLine(progress)}\n`);
  state.lastPhase = progress.phase;
};

/** Non-TTY rendering (CI/pipe): phase transitions plus a periodic count
 * every PERIODIC_EVERY groups — log-friendly, no control codes. */
const renderPipedProgress = (
  write: (chunk: string) => void,
  progress: ScanProgress,
  state: PrinterState,
): void => {
  if (progress.phase === "scan") {
    if (
      progress.done !== progress.total &&
      progress.done - state.lastPeriodicDone >= PERIODIC_EVERY
    ) {
      state.lastPeriodicDone = progress.done;
      write(`[scan] ${progress.done}/${progress.total}\n`);
    }
    return;
  }
  if (progress.phase !== state.lastPhase) {
    state.lastPhase = progress.phase;
    write(`${phaseLine(progress)}\n`);
  }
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
  const state: PrinterState = { lastPeriodicDone: -1, lastPhase: "" };
  const onProgress = (progress: ScanProgress): void => {
    if (isTty) {
      renderTtyProgress(write, progress, state);
      return;
    }
    renderPipedProgress(write, progress, state);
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
