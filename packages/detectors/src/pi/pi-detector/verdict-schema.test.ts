import { describe, expect, it } from "vitest";

import { parseModelJson, parsePiVerdict, verifyVerdictFindings } from "./verdict-schema.js";

const VALID = JSON.stringify({
  findings: [
    {
      kind: "person-name",
      line: 3,
      excerpt: "Иванов И. И.",
      rationale: "employee name",
    },
  ],
});

const bareVerdictTest = (): void => {
  it("bare JSON → verdict", () => {
    expect(parsePiVerdict(VALID)?.findings).toHaveLength(1);
  });
};

const fencedVerdictTest = (): void => {
  it("```json fence → body is extracted", () => {
    const fenced = `Here is the result:\n\`\`\`json\n${VALID}\n\`\`\`\nDone.`;
    expect(parsePiVerdict(fenced)?.findings[0]?.kind).toBe("person-name");
  });
};

const proseVerdictTest = (): void => {
  it("surrounding prose without fences → brace-span", () => {
    // toBeDefined() would also pass on null, so the parsed verdict itself
    // has to be checked: the brace-span extraction is the contract.
    expect(parsePiVerdict(`Sure! ${VALID} ok`)?.findings).toHaveLength(1);
  });
};

const emptyVerdictTest = (): void => {
  it("empty findings — a valid verdict", () => {
    expect(parsePiVerdict('{"findings":[]}')).toEqual({ findings: [] });
  });
};

const kindsTest = (): void => {
  it.each(["personal-data", "corporate-sensitive"] as const)(
    "accepts %s in the full-mode baseline schema",
    (kind) => {
      const response = JSON.stringify({
        findings: [{ kind, line: 1, excerpt: "sensitive", rationale: "verified" }],
      });
      expect(parsePiVerdict(response)?.findings[0]?.kind).toBe(kind);
    },
  );
};

const REJECT_CASES = [
  ["invalid JSON", "{not json"],
  ["not an object", "[1,2]"],
  ["missing findings", { result: [] }],
  ["extra top-level key", { findings: [], extra: 1 }],
  [
    "invalid kind",
    {
      findings: [{ kind: "agw-entity", line: 1, excerpt: "x", rationale: "r" }],
    },
  ],
  [
    "line = 0",
    {
      findings: [{ kind: "person-name", line: 0, excerpt: "x", rationale: "r" }],
    },
  ],
  [
    "empty excerpt",
    {
      findings: [{ kind: "person-name", line: 1, excerpt: "", rationale: "r" }],
    },
  ],
  [
    "extra key in a finding",
    {
      findings: [
        {
          kind: "person-name",
          line: 1,
          excerpt: "x",
          rationale: "r",
          confidence: "high",
        },
      ],
    },
  ],
  ["missing rationale", { findings: [{ kind: "person-name", line: 1, excerpt: "x" }] }],
] as const;

const rejectsTest = (): void => {
  it.each(REJECT_CASES)("reject: %s", (_label, input) => {
    const text = typeof input === "string" ? input : JSON.stringify(input);
    expect(parsePiVerdict(text)).toBeUndefined();
  });
};

describe("parsePiVerdict", () => {
  bareVerdictTest();
  fencedVerdictTest();
  proseVerdictTest();
  emptyVerdictTest();
  kindsTest();
  rejectsTest();
});

const source = "line one\napi.northwind.example here\nline three\nИван Петров\n";

const finding = (line: number, excerpt: string) => ({
  kind: "internal-domain" as const,
  line,
  excerpt,
  rationale: "r",
});

const verifiedTest = (): void => {
  it("excerpt on the claimed line → verified unchanged", () => {
    const { verified, dropped } = verifyVerdictFindings(
      [finding(2, "api.northwind.example")],
      source,
    );
    expect(verified).toHaveLength(1);
    expect(verified[0]?.line).toBe(2);
    expect(dropped).toBe(0);
  });
};

const adjacentTest = (): void => {
  it("excerpt on an adjacent line (±1) → verified, line corrected", () => {
    const { verified, dropped } = verifyVerdictFindings(
      [finding(1, "api.northwind.example")],
      source,
    );
    expect(verified[0]?.line).toBe(2);
    expect(dropped).toBe(0);
  });
};

const absentTest = (): void => {
  it("excerpt absent → dropped", () => {
    const { verified, dropped } = verifyVerdictFindings([finding(1, "not in file")], source);
    expect(verified).toHaveLength(0);
    expect(dropped).toBe(1);
  });
};

describe("verifyVerdictFindings", () => {
  verifiedTest();
  adjacentTest();
  absentTest();
});

const RAW_TAB = '{"findings":[{"kind":"person-name","line":1,"excerpt":"a\tb","rationale":"r"}]}';

const rawTabTest = (): void => {
  it("accepts a raw tab inside a string literal (plain JSON.parse rejects it)", () => {
    expect(() => {
      JSON.parse(RAW_TAB);
    }).toThrow();
    expect(parseModelJson(RAW_TAB)).toEqual({
      findings: [{ kind: "person-name", line: 1, excerpt: "a\tb", rationale: "r" }],
    });
  });
};

const controlsTest = (): void => {
  it("escapes every U+0000-U+001F control character inside strings", () => {
    const parsed = parseModelJson('{"k":"\u0001x\ny\r\tz\u001F"}');
    expect(parsed).toEqual({ k: "\u0001x\ny\r\tz\u001F" });
  });
};

const escapesTest = (): void => {
  it("keeps backslash escapes intact while escaping controls", () => {
    // \" must not end the string; a raw tab after it is still inside.
    expect(parseModelJson('{"k":"q\\"\tb\\\\"}')).toEqual({
      k: 'q"\tb\\',
    });
  });
};

const multilineTest = (): void => {
  it("parses a multi-line formatted answer with a raw tab inside excerpt", () => {
    // Newlines and indentation between tokens must stay untouched.
    const text =
      '{\n  "findings": [\n    {\n      "kind": "person-name",\n      "line": 1,\n' +
      '      "excerpt": "a\tb",\n      "rationale": "r"\n    }\n  ]\n}';
    expect(parseModelJson(text)).toEqual({
      findings: [{ kind: "person-name", line: 1, excerpt: "a\tb", rationale: "r" }],
    });
  });
};

const noRepairTabTest = (): void => {
  it("does not repair a backslash followed by a raw tab", () => {
    // `\<TAB>` is an invalid escape, not a control character to escape.
    expect(parseModelJson('{"k":"a\\\tb"}')).toBeUndefined();
  });
};

const controlsOutsideTest = (): void => {
  it("rejects a raw control character outside a string literal", () => {
    // A tab between tokens is ordinary JSON whitespace, not a control error.
    expect(parseModelJson('{"k":\t"v"}')).toEqual({ k: "v" });
    expect(parseModelJson('{"k":"v"\u0001}')).toBeUndefined();
    expect(parseModelJson('{"k":\u0001"v"}')).toBeUndefined();
  });
};

const deviationsTest = (): void => {
  it("does not repair any other deviation", () => {
    expect(parseModelJson("{'k':'v'}")).toBeUndefined();
    expect(parseModelJson('{"k":"v",}')).toBeUndefined();
    expect(parseModelJson('{"k":"a\tb')).toBeUndefined();
  });
};

describe("parseModelJson", () => {
  rawTabTest();
  controlsTest();
  escapesTest();
  multilineTest();
  noRepairTabTest();
  controlsOutsideTest();
  deviationsTest();
});

const rawControlTest = (): void => {
  it("returns the verdict with a tab inside excerpt", () => {
    const text =
      'Result:\n{"findings":[{"kind":"person-name","line":2,"excerpt":"a\tb","rationale":"r"}]}';
    expect(parsePiVerdict(text)?.findings[0]?.excerpt).toBe("a\tb");
  });
};

const rawControlOutsideTest = (): void => {
  it("still returns undefined for a raw control character outside a string", () => {
    expect(parsePiVerdict('{"findings":\u0001[]}')).toBeUndefined();
  });
};

describe("parsePiVerdict with raw control characters", () => {
  rawControlTest();
  rawControlOutsideTest();
});

it("rejects a long unterminated string with escaped quotes within a second", () => {
  const pair = String.raw`\"`;
  const input = `"${pair.repeat(40_000)}`;
  const start = performance.now();
  expect(parseModelJson(input)).toBeUndefined();
  expect(performance.now() - start).toBeLessThan(1000);
});
