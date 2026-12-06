import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { maskSecret } from "./masking.service.js";

const PARAMS = { seed: 20_260_929, numRuns: 300 };
const edge = fc.array(fc.constantFrom("a", "b", "😀"), {
  minLength: 2,
  maxLength: 2,
});
// The middle alphabet is disjoint from the edges, the ellipsis and the
// length suffix, so any middle character in the mask is a leak.
const middle = fc.array(fc.constantFrom("M", "N", "X", "😎"), {
  minLength: 5,
  maxLength: 30,
});

describe("maskSecret properties", () => {
  it("a value longer than 8 code points leaks none of its middle", () => {
    expect(() =>
      fc.assert(
        fc.property(edge, middle, edge, (head, mid, tail) => {
          const count = head.length + mid.length + tail.length;
          const masked = maskSecret([...head, ...mid, ...tail].join(""));
          return (
            masked === `${head.join("")}…${tail.join("")} [${String(count)}]` &&
            masked.isWellFormed()
          );
        }),
        PARAMS,
      ),
    ).not.toThrow();
  });

  it("a value of at most 8 code points is fully hidden", () => {
    expect(() =>
      fc.assert(
        fc.property(
          fc.string({ unit: "grapheme", maxLength: 8 }),
          (value) => [...value].length > 8 || maskSecret(value) === "…",
        ),
        PARAMS,
      ),
    ).not.toThrow();
  });
});

describe("maskSecret width properties", () => {
  const WIDTHS = [0, 1, 2] as const;
  const longValue = fc.string({
    unit: "grapheme",
    minLength: 9,
    maxLength: 40,
  });

  it("a width of k shows at most k characters on each side", () => {
    expect(() =>
      fc.assert(
        fc.property(longValue, fc.constantFrom(...WIDTHS), (value, width) => {
          const chars = [...value];
          const masked = maskSecret(value, width);
          return (
            masked ===
              `${chars.slice(0, width).join("")}…${chars.slice(chars.length - width).join("")} [${String(chars.length)}]` &&
            masked.isWellFormed()
          );
        }),
        PARAMS,
      ),
    ).not.toThrow();
  });

  it("a narrower width never shows a character a wider one hides", () => {
    expect(() =>
      fc.assert(
        fc.property(longValue, (value) => {
          const head = (width: 0 | 1 | 2): string =>
            maskSecret(value, width).split("…")[0] ?? "";
          return (
            head(2).startsWith(head(1)) &&
            head(1).startsWith(head(0)) &&
            head(0) === ""
          );
        }),
        PARAMS,
      ),
    ).not.toThrow();
  });

  it("width 0 output is the ellipsis and the length, whatever the value", () => {
    expect(() =>
      fc.assert(
        fc.property(fc.string({ unit: "grapheme", maxLength: 40 }), (value) => {
          const length = [...value].length;
          return (
            maskSecret(value, 0) ===
            (length <= 8 ? "…" : `… [${String(length)}]`)
          );
        }),
        PARAMS,
      ),
    ).not.toThrow();
  });
});
