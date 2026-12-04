// Finding-context text window (ADR 0018): sanitizing, splitting and
// cutting blob text into display lines. Sanitizing is 1:1 per code point
// so mask offsets never shift.

import type { ApiContextLine } from "./ui-dto.js";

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

const sanitizeChar = (char: string): string => {
  const code = char.codePointAt(0) ?? 0;
  if (code === TAB_CODE) {
    return char;
  }
  if (
    code < CONTROL_END ||
    code === DELETE_CODE ||
    (code >= C1_START && code <= C1_END) ||
    code === BOM_CODE ||
    code === ARABIC_MARK_CODE ||
    (code >= ZERO_WIDTH_START && code <= ZERO_WIDTH_END) ||
    (code >= BIDI_START && code <= BIDI_END) ||
    (code >= INVISIBLE_START && code <= INVISIBLE_END) ||
    (code >= ISOLATE_START && code <= ISOLATE_END) ||
    (code >= INTERLINEAR_START && code <= INTERLINEAR_END)
  ) {
    return REPLACEMENT_CHAR;
  }
  return char;
};

/** 1:1 per code point so mask offsets never shift. */
const sanitizeContextLine = (line: string): string =>
  Array.from(line, sanitizeChar).join("");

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
export const splitContextLines = (text: string): readonly string[] => {
  if (text === "") {
    return [];
  }
  const parts = text.split(/\r?\n/);
  if (
    parts[parts.length - 1] === "" &&
    (text.endsWith("\n") || text.endsWith("\r"))
  ) {
    parts.pop();
  }
  return parts;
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
