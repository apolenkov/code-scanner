import { describe, expect, it } from "vitest";

import { batchClosers, parsePiBatchVerdict, verifyBatchMember } from "./pi-batch-verdict.js";

const FINDING = {
  kind: "person-name",
  line: 1,
  excerpt: "Иван Петров",
  rationale: "employee name",
} as const;

const batchJson = (files: unknown[]): string => JSON.stringify({ files });

const parsesValidTest = (): void => {
  it("parses a valid answer into per-file entries", () => {
    const text = batchJson([
      { file: 1, findings: [FINDING] },
      { file: 2, findings: [] },
    ]);
    const verdict = parsePiBatchVerdict(text, 2);
    if (!verdict.ok) throw new Error("expected ok");
    expect(verdict.entries).toHaveLength(2);
    expect(verdict.entries[0]?.file).toBe(1);
    expect(verdict.entries[0]?.findings[0]).toMatchObject({
      kind: "person-name",
      line: 1,
      excerpt: "Иван Петров",
    });
    expect(verdict.entries[1]?.findings).toEqual([]);
  });
};

const repairsTruncatedTest = (): void => {
  it("repairs an answer truncated by one or two closers", () => {
    const one = '{"files":[{"file":1,"findings":[]}]';
    expect(parsePiBatchVerdict(one, 1).ok).toBe(true);
    const two = '{"files":[{"file":1,"findings":[]}';
    expect(parsePiBatchVerdict(two, 1).ok).toBe(true);
  });
};

const MALFORMED_CASES = [
  '{"files":[{"file":1,"findings":[]', // three closers missing
  '{"files":[{"file":1,"findings":[{"kind":"person-name"', // open string tail
  '{"files":[]}', // no entries for N=1
  '{"files":[{"file":0,"findings":[]}]}', // file below range
  '{"files":[{"file":3,"findings":[]}]}', // file above range for N=1
  '{"files":[],"extra":1}', // root extra key
  '{"files":[{"file":1,"findings":[],"x":0}]}', // entry extra key
  '{"files":[{"file":1,"findings":{}}]}', // findings not an array
  '{"files":[{"file":1,"findings":[{"kind":"bad-kind","line":1,"excerpt":"e","rationale":"r"}]}]}', // invalid finding
  '{"files":[{"file":"1","findings":[]}]}', // file not an integer
  "no json at all",
] as const;

const malformedTest = (): void => {
  it.each(MALFORMED_CASES)("fails on malformed input: %j", (text) => {
    expect(parsePiBatchVerdict(text, 1).ok).toBe(false);
  });
};

const duplicateFilesTest = (): void => {
  it("fails on duplicate file numbers covering fewer than the sub-batch", () => {
    // Two entries for file:1 pass the length check (2 === fileCount)
    // and fail only on the coverage guard (covered.size !== fileCount).
    const text = batchJson([
      { file: 1, findings: [] },
      { file: 1, findings: [] },
    ]);
    expect(parsePiBatchVerdict(text, 2).ok).toBe(false);
  });
};

const fewerFilesTest = (): void => {
  it("fails when the answer covers fewer files than the sub-batch", () => {
    const text = batchJson([{ file: 2, findings: [] }]);
    expect(parsePiBatchVerdict(text, 2).ok).toBe(false);
  });
};

const answerOrderTest = (): void => {
  it("keeps entry order as answered — the caller maps by file number", () => {
    const text = batchJson([
      { file: 2, findings: [] },
      { file: 1, findings: [FINDING] },
    ]);
    const verdict = parsePiBatchVerdict(text, 2);
    if (!verdict.ok) throw new Error("expected ok");
    expect(verdict.entries.map((e) => e.file)).toEqual([2, 1]);
  });
};

describe("batchClosers", () => {
  it.each([
    ['{"files":[{"file":1,"findings":[]}', "]}"],
    ['{"files":[{"file":1,"findings":[]}]', "}"],
  ])("returns the missing closers in stack order: %j → %j", (text, want) => {
    expect(batchClosers(text)).toBe(want);
  });

  it.each([
    '{"files":[{"file":1}]}', // nothing open
    '{"a":"unterminated', // open string
    '{"files":[{"file":1', // three open — beyond the repair budget
    '{"a":]}', // a closing bracket of the wrong kind
    String.raw`{"a":"x\"`, // escaped quote keeps the string open
  ])("returns an empty string when repair is impossible or needless: %j", (text) => {
    expect(batchClosers(text)).toBe("");
  });

  it("ignores brackets inside string literals", () => {
    expect(batchClosers('{"a":"}]"')).toBe("}");
  });
});

describe("parsePiBatchVerdict", () => {
  parsesValidTest();
  repairsTruncatedTest();
  malformedTest();
  duplicateFilesTest();
  fewerFilesTest();
  answerOrderTest();
});

const texts = ["// Автор: Иван Петров\nconst a = 1;", "const b = 2;\nconst c = 3;"];

const verifiedTest = (): void => {
  it("verifies an excerpt on its claimed line", () => {
    const result = verifyBatchMember(
      { file: 1, findings: [{ ...FINDING, line: 1, excerpt: "Иван Петров" }] },
      texts[0] ?? "",
      texts,
    );
    expect(result.verified).toHaveLength(1);
    expect(result.dropped).toBe(0);
    expect(result.misattributed).toBe(0);
    expect(result.unverifiable).toBe(false);
  });
};

const misattributedTest = (): void => {
  it("drops an absent excerpt; verbatim presence in another member counts as misattributed", () => {
    const result = verifyBatchMember(
      {
        file: 2,
        findings: [
          { ...FINDING, line: 1, excerpt: "const b = 2;" },
          { ...FINDING, line: 2, excerpt: "Иван Петров" },
        ],
      },
      texts[1] ?? "",
      texts,
    );
    expect(result.verified).toHaveLength(1);
    expect(result.dropped).toBe(1);
    expect(result.misattributed).toBe(1);
    expect(result.unverifiable).toBe(false);
  });
};

const nowhereTest = (): void => {
  it("an excerpt that exists nowhere is dropped but not misattributed", () => {
    const result = verifyBatchMember(
      { file: 2, findings: [{ ...FINDING, line: 1, excerpt: "nowhere" }] },
      texts[1] ?? "",
      texts,
    );
    expect(result.dropped).toBe(1);
    expect(result.misattributed).toBe(0);
    expect(result.unverifiable).toBe(true);
  });
};

const wrongLineTest = (): void => {
  it("an excerpt found only on a different line of the same file is not misattributed", () => {
    const memberTexts = ["const a = 1;\nconst x = 2;\n// Иван Петров"];
    const result = verifyBatchMember(
      { file: 1, findings: [{ ...FINDING, line: 1, excerpt: "Иван Петров" }] },
      memberTexts[0] ?? "",
      memberTexts,
    );
    expect(result.dropped).toBe(1);
    expect(result.misattributed).toBe(0);
  });
};

const sharedQuoteTest = (): void => {
  it("a quote present in the member's own text and a neighbour's is not misattributed", () => {
    const memberTexts = ["// Иван Петров", "a\nb\nc\n// Иван Петров"];
    const result = verifyBatchMember(
      { file: 2, findings: [{ ...FINDING, line: 1, excerpt: "Иван Петров" }] },
      memberTexts[1] ?? "",
      memberTexts,
    );
    expect(result.dropped).toBe(1);
    expect(result.misattributed).toBe(0);
  });
};

const emptyTest = (): void => {
  it("empty findings verify trivially", () => {
    const result = verifyBatchMember({ file: 1, findings: [] }, texts[0] ?? "", texts);
    expect(result.verified).toEqual([]);
    expect(result.unverifiable).toBe(false);
  });
};

describe("verifyBatchMember", () => {
  verifiedTest();
  misattributedTest();
  nowhereTest();
  wrongLineTest();
  sharedQuoteTest();
  emptyTest();
});
