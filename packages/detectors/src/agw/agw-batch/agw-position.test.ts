import { describe, expect, it } from "vitest";

import type { AgwEntity } from "../agw-transport/agw.client.js";
import { ambiguousSpans, recoverPositions } from "./agw-position.js";

const entity = (original: string, placeholder: string, type = "PERSON"): AgwEntity => ({
  original,
  placeholder,
  type,
});

const singleVerbatimTest = (): void => {
  it("single occurrence → verbatim offset", () => {
    const [pos] = recoverPositions("Привет Иван Петров!", "Привет {{PERSON:1}}!", [
      entity("Иван Петров", "{{PERSON:1}}"),
    ]);
    expect(pos?.matchQuality).toBe("verbatim");
    expect(pos?.offset).toBe(7);
    expect(pos?.length).toBe("Иван Петров".length);
  });
};

const repeatedNameTest = (): void => {
  it("repeated name: 5 occurrences, 2 replacements → first 2 in order", () => {
    const source = "Иванов и Иванов, Иванов; Иванов. Иванов";
    const anonymized = "Иванов и {{P:1}}, {{P:1}}; Иванов. Иванов";
    const positions = recoverPositions(source, anonymized, [entity("Иванов", "{{P:1}}")]);
    // 2 replacements → 2 findings, offsets of the first two occurrences in order.
    expect(positions).toHaveLength(2);
    expect(positions[0]?.offset).toBe(0);
    expect(positions[1]?.offset).toBe(9);
  });
};

const normalizedWhitespaceTest = (): void => {
  it("original not found verbatim → normalized whitespace search", () => {
    const [pos] = recoverPositions("Автор:  Иван   Петров", "Автор: {{PERSON:1}}", [
      entity("Иван Петров", "{{PERSON:1}}"),
    ]);
    expect(pos?.matchQuality).toBe("normalized");
    expect(pos?.offset).toBe(8);
  });
};

const normalizedAllTest = (): void => {
  it("normalized search recovers every expected occurrence, not just the first", () => {
    const source = "Иван  Петров и ещё Иван\tПетров";
    const anonymized = "{{P:1}} и ещё {{P:1}}";
    const positions = recoverPositions(source, anonymized, [entity("Иван Петров", "{{P:1}}")]);
    expect(positions).toHaveLength(2);
    positions.forEach((pos) => {
      expect(pos.matchQuality).toBe("normalized");
      // Offsets/lengths are real source spans — the slice must yield the
      // whitespace variant actually present, not the entity text.
      expect(source.slice(pos.offset ?? -1, (pos.offset ?? 0) + pos.length)).toMatch(
        /^Иван\s+Петров$/,
      );
    });
    expect(positions[0]?.offset).toBe(0);
    expect(positions[1]?.offset).toBe(source.indexOf("Иван\tПетров"));
  });
};

const newlineSpanTest = (): void => {
  it("normalized spans newlines and double spaces, offset preserved", () => {
    const source = "x a\n\nb y";
    const [pos] = recoverPositions(source, "x {{P:1}} y", [entity("a b", "{{P:1}}")]);
    expect(pos?.matchQuality).toBe("normalized");
    expect(pos?.offset).toBe(2);
    expect(pos?.length).toBe(4); // "a\n\nb" — the real source length
  });
};

const metacharactersTest = (): void => {
  it("regex metacharacters in the original match literally", () => {
    const source = "ref: c++  (draft).end";
    const [pos] = recoverPositions(source, "ref: {{P:1}}", [entity("c++ (draft)", "{{P:1}}")]);
    expect(pos?.matchQuality).toBe("normalized");
    expect(source.slice(pos?.offset ?? -1, (pos?.offset ?? 0) + (pos?.length ?? 0))).toBe(
      "c++  (draft)",
    );
  });
};

const unicodePrefixTest = (): void => {
  it("a unicode prefix does not shift a normalized offset", () => {
    const source = "🚀 Автор:  Иван   Петров";
    const [pos] = recoverPositions(source, "🚀 {{P:1}}", [entity("Иван Петров", "{{P:1}}")]);
    expect(pos?.matchQuality).toBe("normalized");
    expect(pos?.offset).toBe(source.indexOf("Иван"));
  });
};

const cappedTest = (): void => {
  it("normalized matches are capped at the expected count", () => {
    const source = "a  b / a   b / a    b";
    const positions = recoverPositions(source, "{{P:1}} only", [entity("a b", "{{P:1}}")]);
    expect(positions).toHaveLength(1);
    expect(positions[0]?.offset).toBe(0);
  });
};

const overlappingTest = (): void => {
  it("overlapping occurrences at different starts are distinct expected matches", () => {
    // "a b\na" and "a b a" share the middle "a" — one shared source char
    // does not make them the same occurrence; both placeholders resolve.
    const source = "a b\na b a";
    const positions = recoverPositions(source, "{{P:1}} {{P:1}}", [entity("a b a", "{{P:1}}")]);
    expect(positions).toHaveLength(2);
    expect(positions[0]).toMatchObject({
      offset: 0,
      length: 5,
      matchQuality: "normalized",
    });
    expect(positions[1]).toMatchObject({
      offset: 4,
      length: 5,
      matchQuality: "verbatim",
    });
  });
};

const absentPlaceholderTest = (): void => {
  it("a placeholder absent from the anonymized text yields no positions", () => {
    // The mapping lists an entity the service never substituted —
    // occurrences without a replacement are not findings.
    const positions = recoverPositions("Иванов был тут", "без замен", [
      entity("Иванов", "{{P:1}}"),
    ]);
    expect(positions).toEqual([]);
  });
};

const mergeOrderTest = (): void => {
  it("verbatim and normalized occurrences merge in source order", () => {
    // normalized hit earlier in the file than the verbatim one — source
    // order, not verbatim-first, decides the first finding.
    const source = "Иван  Петров здесь и Иван Петров там";
    const positions = recoverPositions(source, "{{P:1}} {{P:1}}", [
      entity("Иван Петров", "{{P:1}}"),
    ]);
    expect(positions).toHaveLength(2);
    expect(positions[0]?.matchQuality).toBe("normalized");
    expect(positions[0]?.offset).toBe(0);
    expect(positions[1]?.matchQuality).toBe("verbatim");
    expect(positions[1]?.offset).toBe(source.indexOf("Иван Петров там"));
  });
};

const nothingFoundTest = (): void => {
  it("nothing found → file-level degraded, the finding is not lost", () => {
    const [pos] = recoverPositions("text without a name", "{{P:1}}", [
      entity("Призрак", "{{P:1}}"),
    ]);
    expect(pos?.matchQuality).toBe("degraded");
    expect(pos?.offset).toBeUndefined();
  });
};

const emojiTest = (): void => {
  it("an emoji before the entity does not shift the offset (UTF-16)", () => {
    const source = "🚀 Иванов тут";
    const [pos] = recoverPositions(source, "🚀 {{P:1}} тут", [entity("Иванов", "{{P:1}}")]);
    expect(pos?.offset).toBe(3); // 🚀 = 2 UTF-16 units + a space
  });
};

const longPlaceholderTest = (): void => {
  it("counts a placeholder longer than the regex source limit", () => {
    const placeholder = "p".repeat(33_000);
    const positions = recoverPositions("Иванов тут", placeholder, [entity("Иванов", placeholder)]);
    expect(positions).toHaveLength(1);
    expect(positions[0]).toMatchObject({ offset: 0, matchQuality: "verbatim" });
  });
};

describe("recoverPositions: order-correspondence", () => {
  singleVerbatimTest();
  repeatedNameTest();
  normalizedWhitespaceTest();
  normalizedAllTest();
  newlineSpanTest();
  metacharactersTest();
  unicodePrefixTest();
  cappedTest();
  overlappingTest();
  absentPlaceholderTest();
  mergeOrderTest();
  nothingFoundTest();
  emojiTest();
  longPlaceholderTest();
});

const person = entity("Иванов", "{{P:1}}");

const noAmbiguityEqualTest = (): void => {
  it("occurrences equal to placeholders → no ambiguity", () => {
    expect(ambiguousSpans("Иванов и Иванов", "{{P:1}} и {{P:1}}", [person])).toEqual([]);
  });
};

const noAmbiguityUnusedTest = (): void => {
  it("placeholder never used → no ambiguity", () => {
    expect(ambiguousSpans("Иванов", "Иванов", [person])).toEqual([]);
  });
};

const ambiguousSpansTest = (): void => {
  it("more originals than placeholders → every source span", () => {
    expect(ambiguousSpans("Иванов и Иванов", "{{P:1}} и Иванов", [person])).toEqual([
      { offset: 0, length: 6, matchQuality: "verbatim" },
      { offset: 9, length: 6, matchQuality: "verbatim" },
    ]);
  });
};

describe("ambiguousSpans", () => {
  noAmbiguityEqualTest();
  noAmbiguityUnusedTest();
  ambiguousSpansTest();
});

const overlappingVerbatimTest = (): void => {
  it("overlapping verbatim hits stay verbatim", () => {
    const positions = recoverPositions("aaa", "{{P}}{{P}}", [entity("aa", "{{P}}")]);
    expect(positions.map((p) => [p.offset, p.matchQuality])).toEqual([
      [0, "verbatim"],
      [1, "verbatim"],
    ]);
  });
};

describe("recoverPositions: overlapping exact matches", () => {
  overlappingVerbatimTest();
});
