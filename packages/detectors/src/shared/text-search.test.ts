import { describe, expect, it } from "vitest";

import { escapeRegExp, offsetsOf } from "./text-search.js";

describe("text search", () => {
  it("finds overlapping offsets", () => {
    expect(offsetsOf("aaa", "aa")).toEqual([0, 1]);
  });

  it("treats regular expression characters literally", () => {
    expect(offsetsOf("axb a.b", "a.b")).toEqual([4]);
    expect(escapeRegExp("a.b*")).toBe(String.raw`a\.b\*`);
  });

  it("returns no offsets for an empty needle", () => {
    expect(offsetsOf("abc", "")).toEqual([]);
  });

  it("finds a needle longer than the regular expression source limit", () => {
    const needle = "p".repeat(33_000);
    expect(offsetsOf(`x${needle}y${needle}`, needle)).toEqual([1, 2 + needle.length]);
  });
});
