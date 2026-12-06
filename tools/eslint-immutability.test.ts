import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// OpenSpec change local-mutable-state, capability repository-checks: a `let`
// inside a function is local state and stays allowed; module-level state and
// `var` are rejected.

const eslint = new ESLint();
// A real file: typed linting needs a path the TypeScript project knows. Its
// content is replaced by the text under test.
const source = "packages/core/src/application/fusion.service.ts";

const rulesOf = async (text: string): Promise<readonly string[]> => {
  const [result] = await eslint.lintText(text, { filePath: source });
  return (result?.messages ?? []).flatMap((message) =>
    message.ruleId === null ? [] : [message.ruleId],
  );
};

describe("mutable state policy", { timeout: 30_000 }, () => {
  it("allows a let inside a function without an exemption comment", async () => {
    const rules = await rulesOf(
      "export const total = (values: readonly number[]): number => {\n  let sum = 0;\n  for (const value of values) sum += value;\n  return sum;\n};\n",
    );
    expect(rules).not.toContain("no-restricted-syntax");
  });

  it.each([
    "let counter = 0;\nexport const next = (): number => ++counter;\n",
    "export let counter = 0;\n",
    "var counter = 0;\nexport const read = (): number => counter;\n",
  ])("rejects module-level mutable state: %s", async (text) => {
    expect(await rulesOf(text)).toContain("no-restricted-syntax");
  });

  it("rejects var inside a function", async () => {
    const rules = await rulesOf(
      "export const read = (): number => {\n  var value = 1;\n  return value;\n};\n",
    );
    expect(rules).toContain("no-var");
  });
});
