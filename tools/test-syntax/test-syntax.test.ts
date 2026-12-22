// Tests for the repository ban on silently disabled tests.
import { globSync } from "node:fs";

import { ESLint, type Linter } from "eslint";
import { describe, expect, it } from "vitest";

// The bans come from standards/test-syntax.ts through eslint-config/overrides.ts. The cases run
// on one real file; the last test proves that the rule reaches every test file of the repository.

const eslint = new ESLint();
const ruleName = "test-syntax/banned";
// A real file: typed linting needs a path the TypeScript project knows. Its content is replaced.
const source = "tools/docs-diagrams/spell.test.ts";
const header = 'import { describe, expect, it, test } from "vitest";\n';
const body = "() => { expect(1 + 1).toBe(2); }";

const rulesOf = async (code: string): Promise<readonly (string | null)[]> => {
  const [result] = await eslint.lintText(`${header}${code}\n`, { filePath: source });
  return (result?.messages ?? []).map((message) => message.ruleId);
};

const messagesOf = async (code: string): Promise<readonly string[]> => {
  const [result] = await eslint.lintText(`${header}${code}\n`, { filePath: source });
  const banned = (result?.messages ?? []).filter((message) => message.ruleId === ruleName);
  return banned.map((message) => message.message);
};

const isBanned = async (file: string): Promise<boolean> => {
  const config = (await eslint.calculateConfigForFile(file)) as Linter.Config | undefined;
  const entry = config?.rules?.[ruleName];
  return Array.isArray(entry) && entry[0] === 2;
};

const disabled = [
  'test.todo("x");',
  'it.todo("x");',
  'describe.todo("x");',
  `test("x", { skip: true }, ${body});`,
  `test("x", { todo: true }, ${body});`,
  `it("x", { only: true }, ${body});`,
  `describe("x", { skip: true }, ${body});`,
  `test("x", { ["skip"]: true }, ${body});`,
  'test.concurrent.todo("x");',
  'describe.concurrent.todo("x");',
  'it.skipIf(false).todo("x");',
  `it.concurrent("x", { skip: true }, ${body});`,
  `test.sequential("x", { todo: true }, ${body});`,
  `it.each([1])("x %s", { skip: true }, ${body});`,
  `it.for([1])("x %s", { todo: true }, ${body});`,
  `it.skipIf(false)("x", { todo: true }, ${body});`,
  `it.concurrent.each([1])("x %s", { skip: true }, ${body});`,
  `it.skipIf(false).each([1])("x %s", { todo: true }, ${body});`,
  `it.concurrent.only("x", ${body});`,
  `it.concurrent.skip("x", ${body});`,
  `it.only.each([1])("x %s", ${body});`,
  `describe.skip.each([1])("x %s", ${body});`,
  `it.concurrent.each([1]).only("x", ${body});`,
  'it.skipIf(false).concurrent.todo("x");',
  `it.skipIf(false).concurrent("x", { skip: true }, ${body});`,
  `it.skipIf(false).sequential("x", { todo: true }, ${body});`,
  `it.skipIf(false).concurrent.sequential.each([1])("x %s", { skip: true }, ${body});`,
  `it.each\`a\`("x $a", { skip: true }, ${body});`,
];

const conditional = [
  `if (Date.now() > 0) it("x", ${body});`,
  `Date.now() > 0 ? it("x", ${body}) : null;`,
  `Date.now() > 0 && test("x", ${body});`,
  `Date.now() > 0 || test("x", ${body});`,
  `if (Date.now() > 0) it.concurrent("x", ${body});`,
  `if (Date.now() > 0) it.each([1])("x %s", ${body});`,
  `if (Date.now() > 0) it.skipIf(false)("x", ${body});`,
  `if (Date.now() > 0) it.each\`a\`("x $a", ${body});`,
  `if (Date.now() > 0) { [1].at(0); } else describe.each([1])("x %s", ${body});`,
  `Date.now() > 0 ? it.for([1])("x %s", ${body}) : null;`,
  `Date.now() > 0 && it.sequential("x", ${body});`,
  `Date.now() > 0 && it.skipIf(false).concurrent.each([1])("x %s", ${body});`,
];

const running = [
  `it("x", ${body});`,
  `it("x", { timeout: 5 }, ${body});`,
  `it("x", { skip: false }, ${body});`,
  `it.concurrent("x", { retry: 1 }, ${body});`,
  'it.each([{ skip: true }])("x %o", (value) => { expect(value.skip).toBe(true); });',
  `it.skipIf(process.platform === "win32")("x", ${body});`,
  `it.skipIf(Date.now() > 0 && Date.now() > 1)("x", ${body});`,
  `it.concurrent.each([1])("x %s", ${body});`,
  `describe.each([1])("x %s", () => { it("y", ${body}); });`,
  'it("x", () => { expect(/a/.test("a") && true).toBe(true); });',
  'it("x", () => { if (Date.now() > 0) test.info(); expect(1).toBe(1); });',
];

describe("banned test syntax", () => {
  it.each(disabled)(
    "rejects a test that does not run: %s",
    async (code) => {
      expect(await rulesOf(code)).toContain(ruleName);
    },
    30_000,
  );

  it.each(running)(
    "accepts a running test: %s",
    async (code) => {
      expect(await rulesOf(code)).not.toContain(ruleName);
    },
    30_000,
  );
});

describe("conditional registration", () => {
  it.each(conditional)(
    "rejects a test registered under a condition: %s",
    async (code) => {
      expect(await rulesOf(code)).toContain(ruleName);
    },
    30_000,
  );
});

const emptyMessage = "Give every test a body; a test without one checks nothing.";

const hollow = [
  'it("x", () => {});',
  'it("x", () => {\n  // later\n});',
  'test("x", async () => {\n  /* later */\n});',
  'it("x", function () {\n  // later\n});',
  'it("x", { timeout: 5 }, () => {});',
  'it.concurrent("x", () => {});',
  'it.each([1])("x %s", () => {\n  // later\n});',
  'test("x", { timeout: 5 });',
];

// Ready rules cover these forms.
const ready: readonly (readonly [string, string])[] = [
  ['it("x");', "vitest/no-disabled-tests"],
  ['test("x");', "vitest/no-disabled-tests"],
  ['it("x", () => { expect(true).toBe(true); });', "sonarjs/no-trivial-assertions"],
  ['it("x", () => { expect("a").toEqual("a"); });', "vitest/prefer-to-be"],
  [`describe("s", () => { it("x", ${body}); it("x", ${body}); });`, "vitest/no-identical-title"],
];

describe("hollow tests", () => {
  it.each(hollow)(
    "rejects %s",
    async (code) => {
      expect(await messagesOf(code)).toContain(emptyMessage);
    },
    30_000,
  );

  it.each(ready)(
    "rejects %s",
    async (code, rule) => {
      expect(await rulesOf(code)).toContain(rule);
    },
    30_000,
  );
});

describe("reach of the ban", () => {
  it("keeps the no-restricted-syntax list of the layer", async () => {
    const rules = await rulesOf(
      'export const a = (xs: readonly number[]): readonly number[] => xs.reduce((acc, x) => [...acc, x], []);\ntest.todo("x");',
    );
    expect(rules).toContain("no-restricted-syntax");
    expect(rules).toContain(ruleName);
  }, 30_000);

  it("applies to every test and fixture file", async () => {
    const files = globSync(
      "{apps,packages,tools,eslint-config}/**/*.{test,spec,fixture}.{ts,tsx}",
      {
        exclude: ["**/node_modules/**", "**/dist/**"],
      },
    );
    const reached = await Promise.all(files.map(async (file) => isBanned(file)));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((_, index) => reached[index] === false)).toEqual([]);
  }, 60_000);
});
