import { describe, expect, it } from "vitest";

import { safeEnd, safeStart } from "./utf16-boundary.js";

// "a😀b": 'a' at 0, the pair's high half at 1, its low half at 2, 'b' at 3.
const PAIR_TEXT = "a\u{1F600}b";

describe("safeEnd", () => {
  it("moves an end that splits a pair back before the pair", () => {
    expect(safeEnd(PAIR_TEXT, 2, 0)).toBe(1);
  });

  it("keeps an end on a code point boundary", () => {
    expect(safeEnd(PAIR_TEXT, 1, 0)).toBe(1);
    expect(safeEnd(PAIR_TEXT, 3, 0)).toBe(3);
    expect(safeEnd(PAIR_TEXT, 4, 0)).toBe(4);
  });

  it("never moves an end below the range start", () => {
    expect(safeEnd(PAIR_TEXT, 2, 2)).toBe(2);
  });

  it("ignores a lone high surrogate", () => {
    expect(safeEnd("a\uD83Db", 2, 0)).toBe(2);
  });
});

describe("safeStart", () => {
  it("moves a start on a pair's low half back to include the whole pair", () => {
    expect(safeStart(PAIR_TEXT, 2, 0)).toBe(1);
  });

  it("keeps a start on a code point boundary", () => {
    expect(safeStart(PAIR_TEXT, 1, 0)).toBe(1);
    expect(safeStart(PAIR_TEXT, 3, 0)).toBe(3);
  });

  it("never moves a start below the base", () => {
    expect(safeStart(PAIR_TEXT, 2, 2)).toBe(2);
  });

  it("ignores a lone low surrogate", () => {
    expect(safeStart("a\uDE00b", 1, 0)).toBe(1);
  });
});
