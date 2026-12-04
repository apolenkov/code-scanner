// Terminal-display boundary: text reaching the operator's terminal
// is untrusted — subprocess stderr, config-declared names, .env keys and
// error messages can all carry escape sequences that repaint lines, move
// the cursor, write the clipboard or forge findings output. Every write
// channel funnels through stripTerminalControl; the single documented
// exception is the TTY progress renderer's own app-authored codes, which
// go through Io.rawOut.
//
// Ordinary Unicode is preserved byte-for-byte — only terminal control
// sequences and C0/C1 control characters are removed (\n and \t stay).

// Sequence forms a terminal interprets (ECMA-48). Each literal covers one
// family and is joined by source so the escapes keep their regex meaning:
//   OSC/DCS/SOS/PM/APC: ESC ]|P|X|^|_ + payload + BEL | ST (7-bit ESC \ or
//     the C1 byte 0x9C) — also consumed unterminated to end-of-chunk so a
//     truncated payload cannot print.
//   CSI: ESC [ or the C1 single byte 0x9B — params, intermediates, final.
//   Two-byte/parameterized escapes: ESC + intermediates + one final byte —
//     charset selects, DECSC/DECRC, RI, keypad modes, DECALN, …
/* eslint-disable sonarjs/no-control-regex -- matching terminal control
 * bytes and escape sequences is the entire purpose of this boundary. */
const ESCAPE_SEQUENCE = new RegExp(
  [
    /\x1B[\]PX^_][^\x07\x1B\x9C]*(?:\x07|\x9C|\x1B\\|$)/,
    /(?:\x1B\[|\x9B)[0-?]*[ -/]*[@-~]/,
    /\x1B[ -/]*[0-~]/,
  ]
    .map((sequence) => sequence.source)
    .join("|"),
  "g",
);

// Bare C0 controls other than \n and \t (incl. \r, \b, VT, FF, BEL and a
// leftover ESC), DEL, and the C1 range — a C1 byte without its parameter
// tail is meaningless and dangerous alike.
const CONTROL_CHARS = /[\x00-\x08\x0B-\x1F\x7F-\x9F]/g;
/* eslint-enable sonarjs/no-control-regex */

/** Removes every terminal control sequence and control character from
 * text destined for stdout/stderr; \n, \t and all of Unicode survive. */
/** Unicode format/bidi controls: invisible, but they reorder or disguise
 * the text around them (RLO/LRO overrides, isolates, zero-width joiners) —
 * the C0/C1 strip leaves them intact. */
const FORMAT_CONTROLS =
  /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export const stripTerminalControl = (text: string): string =>
  text
    .replaceAll(ESCAPE_SEQUENCE, "")
    .replaceAll(CONTROL_CHARS, "")
    .replaceAll(FORMAT_CONTROLS, "");
