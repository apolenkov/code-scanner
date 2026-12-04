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
