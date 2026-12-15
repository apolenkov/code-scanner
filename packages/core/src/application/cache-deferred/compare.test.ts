import { describe, expect, it } from "vitest";

import { compareStrings, sortedStrings } from "./compare.js";

describe("compareStrings", () => {
  it("returns 0 for equal strings and the sign of the order otherwise", () => {
    expect(compareStrings("abc", "abc")).toBe(0);
    expect(compareStrings("", "")).toBe(0);
    expect(compareStrings("a", "b")).toBe(-1);
    expect(compareStrings("b", "a")).toBe(1);
    // A strict prefix sorts first.
    expect(compareStrings("ab", "abc")).toBe(-1);
    expect(compareStrings("abc", "ab")).toBe(1);
  });

  it("orders by UTF-16 code units, not by locale: uppercase before lowercase", () => {
    // localeCompare puts "a" before "Z"; code-unit order never does.
    expect(compareStrings("Z", "a")).toBe(-1);
    expect(compareStrings("a", "Z")).toBe(1);
  });

  it("orders Cyrillic by code unit: 'ё' (U+0451) sorts after 'я' (U+044F)", () => {
    expect(compareStrings("я", "ё")).toBe(-1);
    expect(compareStrings("ё", "е")).toBe(1);
  });

  it("orders astral characters by surrogate pair, not by code point", () => {
    const grinning = "\u{1F600}"; // D83D DE00
    const fullwidthTilde = "～"; // BMP, above the surrogate range
    // By code point the emoji is larger; by code unit D83D < FF5E.
    expect(compareStrings(grinning, fullwidthTilde)).toBe(-1);
    expect(compareStrings(fullwidthTilde, grinning)).toBe(1);
    expect(compareStrings(grinning, grinning)).toBe(0);
  });
});

describe("sortedStrings", () => {
  it("returns the values in code-unit order", () => {
    expect(sortedStrings(["b", "я", "a", "Z", "ё", "\u{1F600}", "～"])).toEqual([
      "Z",
      "a",
      "b",
      "я",
      "ё",
      "\u{1F600}",
      "～",
    ]);
  });

  it("returns a sorted copy and leaves the input untouched", () => {
    const input = Object.freeze(["b", "a", "c"]);
    const result = sortedStrings(input);
    expect(result).toEqual(["a", "b", "c"]);
    expect(result).not.toBe(input);
    expect(input).toEqual(["b", "a", "c"]);
  });

  it("handles an empty list and keeps duplicates", () => {
    expect(sortedStrings([])).toEqual([]);
    expect(sortedStrings(["b", "a", "b"])).toEqual(["a", "b", "b"]);
  });
});
