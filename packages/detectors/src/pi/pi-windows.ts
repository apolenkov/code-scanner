// Windows for files over the model's context (spec detector-pi-agent,
// windows for files over the context): a file whose token estimate exceeds the
// target is cut into line-aligned, non-overlapping windows, each sent to pi
// as its own invocation with absolute line numbers. The split is a pure
// function of the text and the target, so two runs see identical windows.

import type { ScanDiagnostic } from "@codescan/core";

import { PI_DIAGNOSTICS } from "./pi.constants.js";
import {
  countDigits,
  estimateFromCounts,
  estimateTokens,
} from "./pi-batch-pack.js";

/** Informational note on a windowed file's result — the count is the
 * scanner's own number, never provider or file text. */
export const windowedDiagnostic = (windows: number): ScanDiagnostic => ({
  code: PI_DIAGNOSTICS.windowed,
  message: `file scanned in ${windows} windows`,
});

export interface PiWindow {
  /** 1-based number of the window's first line in the whole file. */
  readonly startLine: number;
  /** The window's lines joined with `\n` — a verbatim slice of the file. */
  readonly text: string;
}

/** Lines (split on `\n`, so a trailing newline yields a last empty line
 * exactly as the invocation numbers it) packed greedily: a window closes
 * when the next line would push its estimate over the target. A line that
 * alone exceeds the target becomes a window of its own — lines are never
 * cut. A file within the target is a single window starting at line 1. */
export const splitIntoWindows = (
  text: string,
  targetTokens: number,
): readonly PiWindow[] => {
  if (estimateTokens(text) <= targetTokens) {
    return [{ startLine: 1, text }];
  }
  const lines = text.split("\n");
  const windows: PiWindow[] = [];
  // Counts mirror estimateTokens incrementally, so packing a 10k-line file
  // does not re-scan a growing window for every line.
  // eslint-disable-next-line no-restricted-syntax -- greedy packer: the open window grows line by line
  let open: { start: number; chars: number; digits: number; lines: string[] } =
    { start: 1, chars: 0, digits: 0, lines: [] };
  const close = (): void => {
    windows.push({ startLine: open.start, text: open.lines.join("\n") });
  };
  lines.forEach((line, index) => {
    // One newline joins the line to the window; the first line brings none.
    const joined = open.lines.length === 0 ? 0 : 1;
    const chars = open.chars + joined + line.length;
    const lineDigits = countDigits(line);
    const digits = open.digits + lineDigits;
    if (
      open.lines.length > 0 &&
      estimateFromCounts(chars, digits, open.lines.length + 1) > targetTokens
    ) {
      close();
      open = {
        start: index + 1,
        chars: line.length,
        digits: lineDigits,
        lines: [line],
      };
      return;
    }
    open = { start: open.start, chars, digits, lines: [...open.lines, line] };
  });
  close();
  return windows;
};
