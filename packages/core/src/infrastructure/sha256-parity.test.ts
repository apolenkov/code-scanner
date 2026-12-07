import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { sha256Hex } from "../domain/sha256.js";

// The domain keeps its own SHA-256 (ADR 0027). This test checks it against
// node:crypto on generated inputs: ASCII, Cyrillic, emoji and lengths around
// the 55/56/64-byte padding boundaries.
const ALPHABET = ["a", "Z", "0", " ", "/", "\n", "ж", "Ё", "€", "😀"];

const generated = (seed: number, length: number): string =>
  Array.from(
    { length },
    (_, index) =>
      ALPHABET[(seed * 31 + index * 17 + index * index) % ALPHABET.length],
  ).join("");

const INPUTS: readonly string[] = Array.from({ length: 160 }, (_, index) =>
  generated(index, index),
);

describe("sha256Hex parity with node:crypto", () => {
  it.each(INPUTS.map((input) => [input.length, input] as const))(
    "length %i",
    (_length, input) => {
      expect(sha256Hex(input)).toBe(
        createHash("sha256").update(input, "utf8").digest("hex"),
      );
    },
  );
});
