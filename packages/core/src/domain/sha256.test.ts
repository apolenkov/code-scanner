import { describe, expect, it } from "vitest";

import { sha256Hex } from "./sha256.js";

// Expected digests produced by node:crypto sha256 at authoring time; the
// domain purity boundary forbids importing node:crypto inside domain/, so
// the vectors are pinned literally.
const VECTORS: readonly (readonly [string, string])[] = [
  // FIPS 180-4 / RFC 4634 classic vectors.
  ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
  ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  [
    "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
  ],
  [
    "The quick brown fox jumps over the lazy dog",
    "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592",
  ],
  // Padding edge cases: lengths 55/56/64/119 exercise the two-block boundary.
  [
    "x".repeat(55),
    "d5e285683cd4efc02d021a5c62014694958901005d6f71e89e0989fac77e4072",
  ],
  [
    "x".repeat(56),
    "04c26261370ee7541549d16dee320c723e3fd14671e66a099afe0a377c16888e",
  ],
  [
    "x".repeat(64),
    "7ce100971f64e7001e8fe5a51973ecdfe1ced42befe7ee8d5fd6219506b5393c",
  ],
  [
    "x".repeat(119),
    "000b48d4edf0fa7bee3c6236ecd2785baa5db4eeb8bb54341b029e0d9fa5fb0c",
  ],
  // Multi-block and multibyte-UTF-8 inputs (TextEncoder path).
  [
    "a".repeat(128),
    "6836cf13bac400e9105071cd6af47084dfacad4e5e302c94bfed24e013afb73e",
  ],
  [
    "Привет, мир",
    "2a2e76364df5ab8f0441d9c88bf7688f7f565f0f6b92a877cc94263e123021e3",
  ],
  [
    "emoji 🔐 тест",
    "b753d3e107c0ca734ea5945943b3c7506ca7c9844914ed4b675145bc19590454",
  ],
];

describe("sha256Hex", () => {
  it.each(VECTORS)("digests %j", (input, expected) => {
    expect(sha256Hex(input)).toBe(expected);
  });

  it("returns 64 lowercase hex characters", () => {
    expect(sha256Hex("code-scanner")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is deterministic", () => {
    expect(sha256Hex("repeat me")).toBe(sha256Hex("repeat me"));
  });
});
