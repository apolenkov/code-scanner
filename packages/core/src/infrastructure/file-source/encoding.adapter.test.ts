import { describe, expect, it } from "vitest";

import { BINARY_SNIFF_BYTES, decodeFile } from "./encoding.adapter.js";

const utf8 = (text: string): Buffer => Buffer.from(text, "utf8");

describe("decodeFile", () => {
  it("decodes valid UTF-8", () => {
    const result = decodeFile(utf8("const token = 1; // токен\n"));
    expect(result).toEqual({ ok: true, text: "const token = 1; // токен\n" });
  });

  it("decodes an empty buffer to empty text", () => {
    expect(decodeFile(Buffer.alloc(0))).toEqual({ ok: true, text: "" });
  });

  it("flags NUL inside the first 8 KiB as binary", () => {
    const result = decodeFile(Buffer.concat([utf8("abc"), Buffer.from([0]), utf8("def")]));
    expect(result).toEqual({ ok: false, reason: "binary" });
  });

  it("flags UTF-16-shaped content as binary (NUL bytes)", () => {
    const utf16le = Buffer.from("secret", "utf16le");
    expect(decodeFile(utf16le)).toEqual({ ok: false, reason: "binary" });
  });

  it("does not flag NUL beyond the 8 KiB sniff window", () => {
    const buf = Buffer.concat([Buffer.alloc(BINARY_SNIFF_BYTES, 0x61), Buffer.from([0])]);
    const result = decodeFile(buf);
    expect(result.ok).toBe(true);
  });
});

describe("decodeFile cp1251 fallback", () => {
  it("falls back to cp1251 when UTF-8 is invalid", () => {
    // "Ivanov" in cp1251 — invalid UTF-8.
    const cp1251 = Buffer.from([0xc8, 0xe2, 0xe0, 0xed, 0xee, 0xe2]);
    expect(decodeFile(cp1251)).toEqual({ ok: true, text: "Иванов" });
  });

  it("decodes a full cp1251 sentence with punctuation", () => {
    // "Hello, world!" in cp1251.
    const cp1251 = Buffer.from([
      0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x2c, 0x20, 0xec, 0xe8, 0xf0, 0x21,
    ]);
    expect(decodeFile(cp1251)).toEqual({ ok: true, text: "Привет, мир!" });
  });

  it("fails with 'encoding' when bytes are unmapped even in cp1251 (0x98)", () => {
    const buf = Buffer.from([0x41, 0x98, 0x42]);
    expect(decodeFile(buf)).toEqual({ ok: false, reason: "encoding" });
  });
});

describe("decodeFile UTF-16 payloads", () => {
  it("does not return UTF-16 Cyrillic as valid UTF-8 text", () => {
    // UTF-16LE Cyrillic without spaces — every byte is < 0x80 and non-zero,
    // so the NUL sniff sees nothing and strict UTF-8 accepts the payload.
    const text = "ПриветМир";
    const utf16 = Buffer.alloc(text.length * 2);
    Array.from(text).forEach((ch, i) => {
      utf16.writeUInt16LE(ch.codePointAt(0) ?? 0, i * 2);
    });

    const result = decodeFile(utf16);

    expect(result.ok ? result.text : result.reason).toBe("encoding");
  });
});

describe("decodeFile control-character sampling", () => {
  it("keeps long UTF-8 logs with sparse ANSI control characters", () => {
    const text = `\x1B[32mINFO\x1B[0m start\n${"line\n".repeat(1000)}`;
    expect(decodeFile(utf8(text))).toEqual({ ok: true, text });
  });

  it("rejects dense controls later within the sniff window", () => {
    const text = `plain text\n${"\x04A".repeat(1000)}${"line\n".repeat(1000)}`;
    expect(decodeFile(utf8(text))).toEqual({ ok: false, reason: "encoding" });
  });

  it("decodes a code point split by the sniff boundary", () => {
    const text = `${"a".repeat(BINARY_SNIFF_BYTES - 1)}é`;
    expect(decodeFile(utf8(text))).toEqual({ ok: true, text });
  });

  it("does not sample control characters after the first 8 KiB", () => {
    const text = "é".repeat(BINARY_SNIFF_BYTES / 2) + "\x04A".repeat(2000);
    expect(decodeFile(utf8(text))).toEqual({ ok: true, text });
  });
});
