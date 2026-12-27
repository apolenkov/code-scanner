import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { packTexts, splitPackedEntities } from "./agw-pack.js";
import type { PositionedEntity } from "./agw-position.js";

const PARAMS = { seed: 20_260_929, numRuns: 200 };
const LIMIT = 80;
// Astral characters make the UTF-16 length differ from the code point count.
const text = fc
  .array(fc.constantFrom("a", "b", " ", "\n", "-", "😀"), { maxLength: 30 })
  .map((chars) => chars.join(""));
const items = fc
  .array(text, { maxLength: 40 })
  .map((texts) => texts.map((value, index) => ({ index, text: value })));

/** The invariants of the retired unit case, at any limit: slices, member
 * order, the limit itself and determinism. Throws on a broken invariant. */
const holdsPackInvariants = (
  input: readonly { readonly index: number; readonly text: string }[],
  limit: number,
): boolean => {
  const requests = packTexts(input, limit);
  const seen = requests.flatMap((request) =>
    request.members.map((member) => {
      if (request.text.length > limit) throw new Error("over limit");
      const original = input[member.index]?.text;
      if (request.text.slice(member.start, member.end) !== original) {
        throw new Error("slice mismatch");
      }
      return member.index;
    }),
  );
  return (
    seen.join() === input.map(({ index }) => index).join() &&
    JSON.stringify(packTexts(input, limit)) === JSON.stringify(requests)
  );
};

/** Demo-scale fixture of the retired unit case: 500 texts, emoji every
 * seventh — UTF-16 length differs from the code point count at scale. */
const SCALE_LIMIT = 300;
const scaleTexts = Array.from({ length: 500 }, (_, index) => ({
  index,
  text: index % 7 === 0 ? "😀".repeat(3 + (index % 11)) : "x".repeat(1 + (index % 40)),
}));

const packPropertiesTest = (): void => {
  it("members slice back to their text, keep order, respect the limit", async () => {
    await expect(
      fc.assert(
        fc.property(items, (input) => holdsPackInvariants(input, LIMIT)),
        PARAMS,
      ),
    ).resolves.toBeUndefined();
    // the same invariants at scale, where packing must really split
    expect(packTexts(scaleTexts, SCALE_LIMIT).length).toBeGreaterThan(1);
    expect(holdsPackInvariants(scaleTexts, SCALE_LIMIT)).toBe(true);
  });
};

describe("packTexts properties", () => {
  packPropertiesTest();
});

interface RebaseCase {
  readonly input: readonly { readonly index: number; readonly text: string }[];
  readonly pickMember: number;
  readonly a: number;
  readonly b: number;
}

const holdsRebaseInvariant = ({ input, pickMember, a, b }: RebaseCase): boolean => {
  const [request] = packTexts(input, Number.MAX_SAFE_INTEGER);
  const members = (request?.members ?? []).filter((member) => member.end > member.start);
  const member = members[pickMember % members.length];
  if (request === undefined || member === undefined) return false;
  const length = member.end - member.start;
  const from = a % length;
  const to = from + 1 + (b % (length - from));
  const original = request.text.slice(member.start + from, member.start + to);
  const entity: PositionedEntity = {
    entity: { original, placeholder: "{{P:1}}", type: "PERSON" },
    offset: member.start + from,
    length: original.length,
    matchQuality: "verbatim",
  };
  const split = splitPackedEntities(request, [entity]);
  const [rebased] = split?.byMember.get(member.index) ?? [];
  const memberText = input[member.index]?.text ?? "";
  return (
    split?.rescan.size === 0 &&
    rebased?.offset !== undefined &&
    memberText.slice(rebased.offset, rebased.offset + rebased.length) === original
  );
};

const rebasePropertyInput = fc
  .tuple(
    items.filter((input) => input.some((entry) => entry.text.length > 0)),
    fc.nat(),
    fc.nat(),
    fc.nat(),
  )
  .map(([input, pickMember, a, b]) => ({ input, pickMember, a, b }));

const rebaseTest = (): void => {
  it("an entity inside one member is rebased to that member's text", async () => {
    await expect(
      fc.assert(
        fc.property(rebasePropertyInput, (input) => holdsRebaseInvariant(input)),
        PARAMS,
      ),
    ).resolves.toBeUndefined();
  });
};

describe("splitPackedEntities properties", () => {
  rebaseTest();
});
