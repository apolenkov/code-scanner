import { describe, expect, it } from "vitest";

import { maskExcerpt, maskSecret } from "./masking.service.js";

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
