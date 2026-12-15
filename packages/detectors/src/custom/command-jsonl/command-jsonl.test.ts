import { describe, expect, it } from "vitest";

import { parseCustomJsonl } from "./command-jsonl.js";

const line = (value: unknown): string => JSON.stringify(value);

const jsonlTest1 = (): void => {
  it("parses JSONL findings {kind, excerpt, line?, confidence?}", () => {
    const stdout = [
      line({ kind: "person-name", excerpt: "Иван Петров", line: 2 }),
      line({
        kind: "credential-secret",
        excerpt: "sk-123",
        confidence: "high",
      }),
      line({ kind: "internal-domain", excerpt: "northwind.example" }),
    ].join("\n");
    const parsed = parseCustomJsonl(stdout);
    expect(parsed.invalidLines).toBe(0);
    expect(parsed.findings).toEqual([
      { kind: "person-name", excerpt: "Иван Петров", line: 2 },
      { kind: "credential-secret", excerpt: "sk-123", confidence: "high" },
      { kind: "internal-domain", excerpt: "northwind.example" },
    ]);
  });
};

const jsonlTest2 = (): void => {
  it("skips blank lines", () => {
    const parsed = parseCustomJsonl(`\n  \n${line({ kind: "agw-entity", excerpt: "x" })}\n\n`);
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.invalidLines).toBe(0);
  });
};

const jsonlTest3 = (): void => {
  it("counts non-JSON lines as invalid without dropping valid ones", () => {
    const parsed = parseCustomJsonl(
      ["not json at all", line({ kind: "person-name", excerpt: "Иван" }), "{broken"].join("\n"),
    );
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.invalidLines).toBe(2);
  });
};

const jsonlTest4 = (): void => {
  it("rejects a line whose kind is not a FindingKind", () => {
    const parsed = parseCustomJsonl(line({ kind: "nonsense", excerpt: "x" }));
    expect(parsed.findings).toHaveLength(0);
    expect(parsed.invalidLines).toBe(1);
  });
};

const jsonlTest5 = (): void => {
  it("rejects empty excerpt, bad line and bad confidence", () => {
    const parsed = parseCustomJsonl(
      [
        line({ kind: "person-name", excerpt: "" }),
        line({ kind: "person-name", excerpt: "x", line: 0 }),
        line({ kind: "person-name", excerpt: "x", line: 1.5 }),
        line({ kind: "person-name", excerpt: "x", confidence: "sure" }),
        line({ kind: "person-name" }),
      ].join("\n"),
    );
    expect(parsed.findings).toHaveLength(0);
    expect(parsed.invalidLines).toBe(5);
  });
};

const jsonlTest6 = (): void => {
  it("rejects lines with unknown keys (strict wire schema)", () => {
    const parsed = parseCustomJsonl(line({ kind: "person-name", excerpt: "x", rationale: "why" }));
    expect(parsed.findings).toHaveLength(0);
    expect(parsed.invalidLines).toBe(1);
  });
};

const jsonlTest7 = (): void => {
  it("rejects non-object JSON lines", () => {
    const parsed = parseCustomJsonl(['"str"', "42", "[1,2]", "null"].join("\n"));
    expect(parsed.findings).toHaveLength(0);
    expect(parsed.invalidLines).toBe(4);
  });
};

describe("parseCustomJsonl", () => {
  jsonlTest1();
  jsonlTest2();
  jsonlTest3();
  jsonlTest4();
  jsonlTest5();
  jsonlTest6();
  jsonlTest7();
});

describe("parseCustomJsonl excerpt validation", () => {
  it("rejects a whitespace-only excerpt as an invalid line", () => {
    // " " passes a length check but carries no evidence the verifier could
    // match against the file text.
    const parsed = parseCustomJsonl(line({ kind: "person-name", excerpt: " ".repeat(3) }));
    expect(parsed.findings).toEqual([]);
    expect(parsed.invalidLines).toBe(1);
  });
});
