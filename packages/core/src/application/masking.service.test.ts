import { describe, expect, it } from "vitest";

import {
  DEFAULT_MASK_EDGE,
  isMaskEdge,
  type MaskEdge,
  maskExcerpt,
  maskSecret,
} from "./masking.service.js";

describe("maskSecret", () => {
  it("hides short values entirely — length <= 8 shows only the ellipsis", () => {
    expect(maskSecret("")).toBe("…");
    expect(maskSecret("a")).toBe("…");
    expect(maskSecret("abcd")).toBe("…");
    // Two edges on a 5–8-char value would expose most of it.
    expect(maskSecret("abcde")).toBe("…");
    expect(maskSecret("abcdefgh")).toBe("…");
  });

  it("keeps only the two edge characters plus the length", () => {
    expect(maskSecret("abcdefghi")).toBe("ab…hi [9]");
    expect(maskSecret("super-secret-token-value")).toBe("su…ue [24]");
    expect(maskSecret("AKIAIOSFODNN7EXAMPLE")).toBe("AK…LE [20]");
  });

  it("never contains the full source value", () => {
    const secret = "ghp_16C7e42F292c6912E7710c838347Ae178B4a";
    const masked = maskSecret(secret);
    expect(masked).not.toContain(secret);
    expect(masked.startsWith("gh")).toBe(true);
    expect(masked.endsWith("[40]")).toBe(true);
  });

  it("counts code points, not UTF-16 units — no broken surrogates", () => {
    // emoji = 2 UTF-16 units, 1 code point; «a😀bcdefghi» = 10 code points.
    expect(maskSecret("a😀bcdefghi")).toBe("a😀…hi [10]");
    expect(maskSecret("😀😀😀😀")).toBe("…");
  });
});

describe("maskExcerpt", () => {
  it("returns the raw value when reveal is on", () => {
    expect(maskExcerpt("super-secret-token-value", true)).toBe(
      "super-secret-token-value",
    );
  });

  it("masks the value when reveal is off", () => {
    expect(maskExcerpt("super-secret-token-value", false)).toBe("su…ue [24]");
  });
});

describe("mask edge width", () => {
  const WIDTHS: readonly MaskEdge[] = [0, 1, 2];
  const secret = "super-secret-token-value";

  it("defaults to the historical two characters", () => {
    expect(DEFAULT_MASK_EDGE).toBe(2);
    expect(maskSecret(secret)).toBe(maskSecret(secret, 2));
    expect(maskExcerpt(secret, false)).toBe(maskExcerpt(secret, false, 2));
  });

  it("keeps the requested number of characters at each edge", () => {
    expect(maskSecret(secret, 2)).toBe("su…ue [24]");
    expect(maskSecret(secret, 1)).toBe("s…e [24]");
    expect(maskSecret(secret, 0)).toBe("… [24]");
  });

  it("at width 0 shows no character of the value, only the length", () => {
    const masked = maskSecret("AKIAIOSFODNN7EXAMPLE", 0);
    expect(masked).toBe("… [20]");
    // Only the ellipsis stays once the length suffix is set aside.
    expect(masked.replace(/ \[\d+\]$/, "")).toBe("…");
    expect(masked).not.toMatch(/[A-Za-z]/);
  });

  it("hides every value of up to 8 characters entirely at any width", () => {
    for (const edge of WIDTHS) {
      for (const length of [0, 1, 2, 4, 5, 8]) {
        expect(maskSecret("x".repeat(length), edge), `${edge}/${length}`).toBe(
          "…",
        );
      }
    }
  });

  it("switches to the edged form exactly above 8 characters", () => {
    expect(maskSecret("abcdefgh", 2)).toBe("…");
    expect(maskSecret("abcdefghi", 2)).toBe("ab…hi [9]");
    expect(maskSecret("abcdefghi", 1)).toBe("a…i [9]");
    expect(maskSecret("abcdefghi", 0)).toBe("… [9]");
    expect(maskSecret("abcdefghij", 1)).toBe("a…j [10]");
    expect(maskSecret("abcdefghij", 0)).toBe("… [10]");
  });

  it("counts code points at every width — no broken surrogate", () => {
    // a😀bcdefghi = 10 code points, the emoji is the second one.
    expect(maskSecret("a😀bcdefghi", 2)).toBe("a😀…hi [10]");
    expect(maskSecret("a😀bcdefghi", 1)).toBe("a…i [10]");
    expect(maskSecret("😀bcdefghi😎", 1)).toBe("😀…😎 [10]");
    expect(maskSecret("😀bcdefghi😎", 1).isWellFormed()).toBe(true);
    expect(maskSecret("😀bcdefghi😎", 0)).toBe("… [10]");
    expect(maskSecret("😀😀😀😀", 0)).toBe("…");
  });

  it("never reveals more at a narrower width", () => {
    const edges = (masked: string): string => masked.split(" [")[0] ?? "";
    expect(edges(maskSecret(secret, 1)).length).toBeLessThan(
      edges(maskSecret(secret, 2)).length,
    );
    expect(edges(maskSecret(secret, 0))).toBe("…");
  });

  it("maskExcerpt passes the width on and ignores it under reveal", () => {
    expect(maskExcerpt(secret, false, 0)).toBe("… [24]");
    expect(maskExcerpt(secret, false, 1)).toBe("s…e [24]");
    expect(maskExcerpt(secret, true, 0)).toBe(secret);
    expect(maskExcerpt(secret, true, 1)).toBe(secret);
  });

  it("isMaskEdge accepts exactly 0, 1 and 2", () => {
    for (const value of [0, 1, 2]) expect(isMaskEdge(value)).toBe(true);
    for (const value of [
      -1,
      3,
      0.5,
      1.5,
      "1",
      "",
      null,
      undefined,
      true,
      NaN,
    ]) {
      expect(isMaskEdge(value), String(value)).toBe(false);
    }
  });
});
