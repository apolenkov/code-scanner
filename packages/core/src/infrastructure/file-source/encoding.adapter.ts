// File-content decoding (spec scan-orchestration: "encodings and size
// limits", design D5): strict UTF-8 → cp1251 fallback via iconv-lite
// (RU legacy) → skipped(encoding). The binary signal — a NUL in the
// first 8 KiB — cuts UTF-16 whose text is Latin-1 (its high bytes are
// NUL); UTF-16 beyond that range (Cyrillic: high byte 0x04) is caught by
// the control-character guard below instead. Mojibake: bytes unmapped in
// cp1251 yield U+FFFD and count as a decode failure; other legacy
// encodings (KOI8-R and friends) do decode as cp1251 — that residue is
// accepted, the alternative is a charset detector.

import iconv from "iconv-lite";

import type { SkipReason } from "../../domain/verdict/file-item.js";

const SNIFF_WINDOW_KIB = 8;
const BYTES_PER_KIB = 1024;

/** Byte window of the binary sniff: a NUL in the first 8 KiB → binary. */
export const BINARY_SNIFF_BYTES = SNIFF_WINDOW_KIB * BYTES_PER_KIB;

const NUL_BYTE = 0;
const UTF8_ENCODING = "utf-8";
const LEGACY_ENCODING = "cp1251";

/**
 * iconv-lite replaces bytes without a cp1251 mapping by U+FFFD
 * (defaultCharUnicode), and legal cp1251 text cannot produce U+FFFD — so
 * the character in decoded text means the file is not cp1251.
 */
const REPLACEMENT_CODEPOINT = 0xff_fd;
const REPLACEMENT_CHAR = String.fromCodePoint(REPLACEMENT_CODEPOINT);

const UTF8_STRICT_DECODER = new TextDecoder(UTF8_ENCODING, { fatal: true });

/** Decode-failure reasons — a subset of SkipReason. */
export type DecodeFailureReason = Extract<SkipReason, "binary" | "encoding">;

export type DecodeResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: DecodeFailureReason };

const CONTROL_RATIO_LIMIT = 0.1;
/** End of the printable ASCII range: below it sits a control code point. */
const CONTROL_CODE_MAX = 0x20;

const isControlCharacter = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;
  return code < CONTROL_CODE_MAX && char !== "\t" && char !== "\n" && char !== "\r";
};

/** UTF-16 content read as UTF-8 has no NULs to sniff (Cyrillic high byte
 * 0x04) and decodes as *valid* UTF-8 into control-laden garbage; a decoded
 * sample with mostly control characters is such a payload, not text. */
const looksLikeGarbledUnicode = (buf: Buffer, text: string): boolean => {
  // A byte window cannot contain more UTF-16 units than bytes. Most source files
  // have no suspicious controls, so skip the exact byte sample and its allocations.
  if (!/[^\t\n\r\u0020-\u{10FFFF}]/u.test(text.slice(0, BINARY_SNIFF_BYTES))) return false;
  // The full buffer has decoded strictly. Streaming omits only a partial code point at the edge.
  const sampleText = new TextDecoder(UTF8_ENCODING, { fatal: true }).decode(
    buf.subarray(0, BINARY_SNIFF_BYTES),
    { stream: true },
  );
  const sample = Array.from(sampleText);
  return sample.filter(isControlCharacter).length / sample.length > CONTROL_RATIO_LIMIT;
};

/** Sniffs binary and decodes text: strict UTF-8 → cp1251 → encoding. */
export const decodeFile = (buf: Buffer): DecodeResult => {
  if (buf.subarray(0, BINARY_SNIFF_BYTES).includes(NUL_BYTE)) {
    return { ok: false, reason: "binary" };
  }
  try {
    const text = UTF8_STRICT_DECODER.decode(buf);
    return looksLikeGarbledUnicode(buf, text)
      ? { ok: false, reason: "encoding" }
      : { ok: true, text };
  } catch {
    // Invalid UTF-8 — try cp1251 below.
  }
  const decoded = iconv.decode(buf, LEGACY_ENCODING);
  return decoded.includes(REPLACEMENT_CHAR)
    ? { ok: false, reason: "encoding" }
    : { ok: true, text: decoded };
};
