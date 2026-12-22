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

const emptyMessage = "Do not leave a test empty; write its assertions or remove it.";
const constantMessage =
  "Do not switch tests off with a constant skipIf or runIf condition; keep the test running or remove it.";
const optionMessage =
  "Do not pass only, skip or todo options to tests; keep the test running or remove it.";
const modifierMessage =
  "Do not use only, skip or todo on tests; keep the test running or remove it.";
const conditionalMessage =
  "Do not register tests under if, a ternary or a logical operator; use a loop or skipIf.";
const alias = 'import { test as check, describe as group } from "vitest";\n';

const rejected: readonly (readonly [string, string])[] = [
  ['it("x", () => {});', emptyMessage],
  ['it("x", () => {\n  // later\n});', emptyMessage],
  ['test("x", async () => {\n  /* later */\n});', emptyMessage],
  ['it("x", function () {\n  // later\n});', emptyMessage],
  ['it("x", () => {\n  // later\n}, 5000);', emptyMessage],
  ['it("x", { timeout: 5 }, () => {});', emptyMessage],
  ['it("x", () => { ; });', emptyMessage],
  ['it("x", () => { return; });', emptyMessage],
  ['it("x", () => undefined);', emptyMessage],
  ['it.concurrent("x", () => {});', emptyMessage],
  ['it.each([1])("x %s", () => {\n  // later\n});', emptyMessage],
  ['it.skipIf(Date.now() > 0)("x", () => {});', emptyMessage],
  ['it("x");', emptyMessage],
  ['test.each([1])("x %s");', emptyMessage],
  [`it.skipIf(true)("x", ${body});`, constantMessage],
  [`it.runIf(false)("x", ${body});`, constantMessage],
  [`describe.skipIf(true)("x", () => { it("y", ${body}); });`, constantMessage],
  [`it.skipIf(1)("x", ${body});`, constantMessage],
  [`it.skipIf("yes")("x", ${body});`, constantMessage],
  [`it.skipIf(!false)("x", ${body});`, constantMessage],
  [`it.skipIf(true as boolean)("x", ${body});`, constantMessage],
  [`it.skipIf(Date.now() > 0 || true)("x", ${body});`, constantMessage],
  [`it.skipIf(1 === 1)("x", ${body});`, constantMessage],
  [`it.runIf(0)("x", ${body});`, constantMessage],
  [`it.skipIf(\`yes\`)("x", ${body});`, constantMessage],
  [`it.runIf(\`\`)("x", ${body});`, constantMessage],
  [`it.runIf(null)("x", ${body});`, constantMessage],
  [`it.runIf(undefined)("x", ${body});`, constantMessage],
  [`it.runIf()("x", ${body});`, constantMessage],
  [`it.runIf(Date.now() > 0 && false)("x", ${body});`, constantMessage],
  [`const off = false;\nit.runIf(off)("x", ${body});`, constantMessage],
  [`it.concurrent.runIf(false).each([1])("x %s", ${body});`, constantMessage],
  [`${alias}check("x", { skip: true }, ${body});`, optionMessage],
  [`${alias}group("x", { todo: true }, ${body});`, optionMessage],
  [`import check from "node:test";\ncheck("x", { skip: true }, ${body});`, optionMessage],
  [`import { it as check } from "node:test";\ncheck("x", { skip: true }, ${body});`, optionMessage],
  [`${alias}check.skip("x", ${body});`, modifierMessage],
  [`${alias}check.todo("x");`, modifierMessage],
  [`${alias}if (Date.now() > 0) check("x", ${body});`, conditionalMessage],
  [`${alias}check.skipIf(true)("x", ${body});`, constantMessage],
  [`${alias}check("x", () => {});`, emptyMessage],
];

const accepted = [
  `it("x", ${body});`,
  'it("x", () => expect(1).toBe(1));',
  'it("x", async () => { await expect(Promise.resolve(1)).resolves.toBe(1); });',
  `it.skipIf(false)("x", ${body});`,
  `it.runIf(true)("x", ${body});`,
  `it.skipIf(\`\`)("x", ${body});`,
  `it.runIf(\`yes\`)("x", ${body});`,
  `it.skipIf()("x", ${body});`,
  `const off = Date.now() > 0;\nit.runIf(off)("x", ${body});`,
  `let off = false;\noff = Date.now() > 0;\nit.runIf(off)("x", ${body});`,
  'const run = (): void => { expect(1).toBe(1); };\nit("x", run);',
  'it.each([() => {}])("x %o", (value) => { expect(value).toBeDefined(); });',
  'describe("x", () => {});',
  `${alias}check("x", { skip: false }, ${body});`,
  `${alias}check("x", ${body});`,
  'import { join as check } from "node:path";\ncheck("x", "skip");',
];

describe("empty, constant and aliased tests", () => {
  it.each(rejected)(
    "rejects %s",
    async (code, message) => {
      expect(await messagesOf(code)).toContain(message);
    },
    30_000,
  );

  it.each(accepted)(
    "accepts %s",
    async (code) => {
      expect(await messagesOf(code)).toEqual([]);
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
