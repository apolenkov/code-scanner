// Finding-context text window (ADR 0018): sanitizing, splitting and
// cutting blob text into display lines. Sanitizing is 1:1 per code point
// so mask offsets never shift.

import type { ApiContextLine } from "../contract/dto.js";

export interface ContextQuery {
  readonly path: string;
  readonly line: number;
  readonly end?: number;
  readonly radius?: number;
}

const TAB_CODE = 0x09;
const CONTROL_END = 0x20;
const C1_START = 0x80;
const C1_END = 0x9f;
const DELETE_CODE = 0x7f;
const BOM_CODE = 0xfe_ff;
const ARABIC_MARK_CODE = 0x06_1c;
const ZERO_WIDTH_START = 0x20_0b;
const ZERO_WIDTH_END = 0x20_0f;
const BIDI_START = 0x20_2a;
const BIDI_END = 0x20_2e;
const INVISIBLE_START = 0x20_60;
const INVISIBLE_END = 0x20_64;
const ISOLATE_START = 0x20_66;
const ISOLATE_END = 0x20_69;
const INTERLINEAR_START = 0xff_f9;
const INTERLINEAR_END = 0xff_fb;
const MAX_LINE_CODEPOINTS = 400;
const WINDOW_PAD = 3;
const REPLACEMENT_CHAR = "�";

const inRange = (code: number, from: number, to: number): boolean => code >= from && code <= to;

const hiddenCode = (code: number): boolean =>
  (code < CONTROL_END && code !== TAB_CODE) ||
  code === DELETE_CODE ||
  inRange(code, C1_START, C1_END) ||
  code === BOM_CODE ||
  code === ARABIC_MARK_CODE ||
  inRange(code, ZERO_WIDTH_START, ZERO_WIDTH_END) ||
  inRange(code, BIDI_START, BIDI_END) ||
  inRange(code, INVISIBLE_START, INVISIBLE_END) ||
  inRange(code, ISOLATE_START, ISOLATE_END) ||
  inRange(code, INTERLINEAR_START, INTERLINEAR_END);

const sanitizeChar = (char: string): string => {
  const code = char.codePointAt(0) ?? 0;
  return hiddenCode(code) ? REPLACEMENT_CHAR : char;
};

/** 1:1 per code point so mask offsets never shift. */
const sanitizeContextLine = (line: string): string => Array.from(line, sanitizeChar).join("");

interface ContextLineExtra {
  readonly text: string;
  readonly truncated: boolean;
}

const cutContextLine = (text: string): ContextLineExtra => {
  const points = Array.from(sanitizeContextLine(text));
  if (points.length <= MAX_LINE_CODEPOINTS) {
    return { text: points.join(""), truncated: false };
  }
  return {
    text: points.slice(0, MAX_LINE_CODEPOINTS).join(""),
    truncated: true,
  };
};

/** Split blob text into display lines: CRLF normalized, a single trailing
 * newline does not create an extra empty line, an empty file has no lines. */
export const splitDisplayLines = (text: string): readonly string[] => {
  if (text === "") {
    return [];
  }
  const parts = text.split(/\r?\n/);
  const trailing = parts[parts.length - 1] === "" && (text.endsWith("\n") || text.endsWith("\r"));
  return trailing ? parts.slice(0, -1) : parts;
};

export const cutWindow = (
  all: readonly string[],
  query: ContextQuery,
  pad?: number,
): readonly ApiContextLine[] => {
  const end = query.end ?? query.line;
  const total = all.length;
  const radius = pad ?? WINDOW_PAD;
  const from = Math.max(1, query.line - radius);
  const to = Math.min(total, end + radius);
  return all.slice(from - 1, to).map((text, index) => ({
    n: from + index,
    ...cutContextLine(text),
  }));
};
