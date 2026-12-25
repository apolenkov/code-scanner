import { describe, expect, it } from "vitest";

import { packTexts, splitPackedEntities } from "./agw-pack.js";
import type { PositionedEntity } from "./agw-position.js";

/** Mirrors the production separator on purpose: a change must fail here. */
const AGW_PACK_SEPARATOR = "\n\n---\n\n";

const entries = (texts: readonly string[]) => texts.map((text, index) => ({ index, text }));

const positioned = (
  original: string,
  offset: number | undefined,
  length = original.length,
): PositionedEntity => ({
  entity: { original, placeholder: "{{PERSON:1}}", type: "PERSON" },
  offset,
  length,
  matchQuality: offset === undefined ? "degraded" : "verbatim",
});

const joinsTest = (): void => {
  it("joins members with the separator and records exact offsets", () => {
    const [request] = packTexts(entries(["ab", "cde", ""]), 100);
    expect(request?.text).toBe(`ab${AGW_PACK_SEPARATOR}cde${AGW_PACK_SEPARATOR}`);
    expect(request?.members).toEqual([
      { index: 0, start: 0, end: 2 },
      { index: 1, start: 2 + AGW_PACK_SEPARATOR.length, end: 5 + 7 },
      { index: 2, start: 5 + 2 * AGW_PACK_SEPARATOR.length, end: 12 + 7 },
    ]);
  });
};

const newRequestTest = (): void => {
  it("starts a new request when the next member does not fit", () => {
    const limit = 10 + AGW_PACK_SEPARATOR.length;
    const requests = packTexts(entries(["a".repeat(10), "b"]), limit);
    expect(requests.map((r) => r.members.length)).toEqual([1, 1]);
  });
};

describe("packTexts", () => {
  joinsTest();
  newRequestTest();
});

const [request] = packTexts(entries(["Ivan", "Petr", "Olga"]), 100);
const sep = AGW_PACK_SEPARATOR.length;
const [first, second, third] = request?.members ?? [];

const rebasesTest = (): void => {
  it("rebases offsets to each member", () => {
    if (request === undefined) throw new Error("no request");
    const split = splitPackedEntities(request, [
      positioned("Ivan", 0),
      positioned("Petr", second?.start ?? -1),
      positioned("ga", (third?.start ?? -1) + 2, 2),
    ]);
    expect(split?.byMember.get(0)?.map((p) => p.offset)).toEqual([0]);
    expect(split?.byMember.get(1)?.map((p) => p.offset)).toEqual([0]);
    expect(split?.byMember.get(2)?.map((p) => p.offset)).toEqual([2]);
    expect(split?.rescan.size).toBe(0);
  });
};

const nextMemberStartTest = (): void => {
  it("an entity ending exactly at the next member start does not rescan it", () => {
    if (request === undefined) throw new Error("no request");
    const offset = (first?.end ?? 0) + 1;
    const split = splitPackedEntities(request, [
      positioned("--", offset, (second?.start ?? 0) - offset),
    ]);
    expect(split?.rescan.size).toBe(0);
  });
};

const separatorSpanTest = (): void => {
  it("marks only the members touched by an entity spanning the separator", () => {
    if (request === undefined) throw new Error("no request");
    const start = (first?.end ?? 0) - 2;
    const split = splitPackedEntities(request, [positioned("an---Pe", start, 2 + sep + 2)]);
    expect([...(split?.rescan ?? [])].toSorted((a, b) => a - b)).toEqual([0, 1]);
    expect(split?.byMember.get(0)).toEqual([]);
    expect(split?.byMember.get(2)).toEqual([]);
  });
};

const separatorInsideTest = (): void => {
  it("drops an entity lying inside the separator", () => {
    if (request === undefined) throw new Error("no request");
    const split = splitPackedEntities(request, [positioned("---", (first?.end ?? 0) + 2, 3)]);
    expect(split?.rescan.size).toBe(0);
    expect([...(split?.byMember.values() ?? [])].flat()).toEqual([]);
  });
};

const separatorEdgeTest = (): void => {
  it("marks a member cut by the separator edge", () => {
    if (request === undefined) throw new Error("no request");
    const split = splitPackedEntities(request, [positioned("n\n\n", (first?.end ?? 0) - 1, 3)]);
    expect([...(split?.rescan ?? [])]).toEqual([0]);
  });
};

const unpositionedTest = (): void => {
  it("returns undefined for an unpositioned entity", () => {
    if (request === undefined) throw new Error("no request");
    expect(splitPackedEntities(request, [positioned("X", undefined)])).toBeUndefined();
  });
};

describe("splitPackedEntities", () => {
  rebasesTest();
  nextMemberStartTest();
  separatorSpanTest();
  separatorInsideTest();
  separatorEdgeTest();
  unpositionedTest();
});
