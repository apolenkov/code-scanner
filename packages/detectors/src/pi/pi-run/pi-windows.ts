// Windows for files over the model's context (spec detector-pi-agent-windows,
// windows for files over the context): a file whose token estimate exceeds the
// target is cut into line-aligned, non-overlapping windows, each sent to pi
// as its own invocation with absolute line numbers. The split is a pure
// function of the text and the target, so two runs see identical windows.

import type { ScanDiagnostic } from "@codescan/core";

import { PI_DIAGNOSTICS } from "../pi.constants.js";
import { countDigits, estimateFromCounts, estimateTokens } from "../pi-batch/pi-batch-pack.js";

/** Informational note on a windowed file's result — the count is the
 * scanner's own number, never provider or file text. */
export const windowedDiagnostic = (windows: number): ScanDiagnostic => ({
  code: PI_DIAGNOSTICS.windowed,
  message: `file scanned in ${String(windows)} windows`,
});

export interface PiWindow {
  /** 1-based number of the window's first line in the whole file. */
  readonly startLine: number;
  /** The window's lines joined with `\n` — a verbatim slice of the file. */
  readonly text: string;
}

interface OpenWindow {
  start: number;
  chars: number;
  digits: number;
  lines: string[];
}

const openWindow = (open: OpenWindow): PiWindow => ({
  startLine: open.start,
  text: open.lines.join("\n"),
});

interface LineMetrics {
  readonly chars: number;
  readonly digits: number;
  readonly lineDigits: number;
  readonly closes: boolean;
}

const measureLine = (open: OpenWindow, line: string, targetTokens: number): LineMetrics => {
  const joined = open.lines.length === 0 ? 0 : 1;
  const chars = open.chars + joined + line.length;
  const lineDigits = countDigits(line);
  const digits = open.digits + lineDigits;
  const closes =
    open.lines.length > 0 &&
    estimateFromCounts(chars, digits, open.lines.length + 1) > targetTokens;
  return { chars, digits, lineDigits, closes };
};

/** Lines (split on `\n`, so a trailing newline yields a last empty line
 * exactly as the invocation numbers it) packed greedily: a window closes
 * when the next line would push its estimate over the target. A line that
 * alone exceeds the target becomes a window of its own — lines are never
 * cut. A file within the target is a single window starting at line 1. */
export const splitIntoWindows = (text: string, targetTokens: number): readonly PiWindow[] => {
  if (estimateTokens(text) <= targetTokens) {
    return [{ startLine: 1, text }];
  }
  const lines = text.split("\n");
  const windows: PiWindow[] = [];
  // Counts mirror estimateTokens incrementally, so packing a 10k-line file
  // does not re-scan a growing window for every line.
  let open: OpenWindow = { start: 1, chars: 0, digits: 0, lines: [] };
  for (const [index, line] of lines.entries()) {
    const metrics = measureLine(open, line, targetTokens);
    if (metrics.closes) {
      windows.push(openWindow(open));
      open = { start: index + 1, chars: line.length, digits: metrics.lineDigits, lines: [line] };
    } else {
      open.chars = metrics.chars;
      open.digits = metrics.digits;
      open.lines.push(line);
    }
  }
  windows.push(openWindow(open));
  return windows;
};
