import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { recoverPositions } from "./agw-position.js";

const PARAMS = { seed: 20_260_929, numRuns: 300 };
// Overlaps ("aaa"), whitespace variants and astral characters on purpose.
const chars = fc.array(fc.constantFrom("a", "b", " ", "\n", "😀"), {
  minLength: 1,
  maxLength: 24,
});
const tokens = (value: string): string => value.split(/\s+/).filter(Boolean).join(" ");

interface PositionCase {
  readonly source: readonly string[];
  readonly a: number;
  readonly b: number;
  readonly placeholders: number;
}

const positionInput = fc
  .tuple(chars, fc.nat(), fc.nat(), fc.integer({ min: 1, max: 5 }))
  .map(([source, a, b, placeholders]) => ({ source, a, b, placeholders }));

const holdsPositionInvariants = ({ source, a, b, placeholders }: PositionCase): boolean => {
  const from = a % source.length;
  const to = from + 1 + (b % (source.length - from));
  const original = source.slice(from, to).join("");
  const text = source.join("");
  const positions = recoverPositions(text, "{{P:1}}".repeat(placeholders), [
    { original, placeholder: "{{P:1}}", type: "PERSON" },
  ]);
  // The entity occurs in the source: never degraded, never more
  // positions than placeholders, strictly increasing offsets.
  // Overlapping verbatim occurrences, counted independently.
  const verbatim = Array.from({ length: text.length }, (_, i) => i).filter((i) =>
    text.startsWith(original, i),
  ).length;
  if (positions.length < Math.min(placeholders, verbatim) || positions.length > placeholders) {
    return false;
  }
  const offsets = positions.map((p) => p.offset ?? -1);
  return (
    offsets.every((o, i) => o >= 0 && (i === 0 || o > (offsets[i - 1] ?? 0))) &&
    positions.every((p) => {
      const slice = text.slice(p.offset ?? 0, (p.offset ?? 0) + p.length);
      return p.matchQuality === "verbatim"
        ? slice === original
        : tokens(slice) === tokens(original);
    })
  );
};

const positionsPropertyTest = (): void => {
  it("every position slices back to the original or its whitespace variant", async () => {
    await expect(
      fc.assert(
        fc.property(positionInput, (input) => holdsPositionInvariants(input)),
        PARAMS,
      ),
    ).resolves.toBeUndefined();
  });
};

describe("recoverPositions properties", () => {
  positionsPropertyTest();
});
