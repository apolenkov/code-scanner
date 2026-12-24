// Tests for the repository mutable-state lint policy.
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Repository mutable-state policy: inside functions loops, `let` and local
// array/Map/Set mutation are allowed; module-level state, parameter
// reassignment and `var` are rejected. Every case runs on a file of each part
// of the config, so a rule narrowed in one part only is caught.

const eslint = new ESLint();
// Real files: typed linting needs a path the TypeScript project knows. Their
// content is replaced by the text under test.
const sources = [
  // apps and packages in general
  "apps/cli/src/main.ts",
  // the stricter part for core application code
  "packages/core/src/application/fusion-mask/fusion.service.ts",
  // the stricter part for detectors
  "packages/detectors/src/oss/oss-detector/oss.detector.ts",
] as const;

const rulesOf = async (text: string, source: string): Promise<readonly string[]> => {
  const [result] = await eslint.lintText(text, { filePath: source });
  return (result?.messages ?? []).flatMap((message) =>
    message.ruleId === null ? [] : [message.ruleId],
  );
};

describe.each(sources)("accumulator copy guard in %s", (source) => {
  it.each([
    "export const a = (xs: readonly number[]): readonly number[] => xs.reduce((acc, x) => [...acc, x], []);\n",
    "export const b = (xs: readonly number[]): ReadonlyMap<number, number> => xs.reduce((acc, x) => new Map([...acc, [x, x]]), new Map());\n",
    "export const c = (xs: readonly string[]): Readonly<Record<string, number>> => xs.reduce((acc, x) => ({ ...acc, [x]: 1 }), {});\n",
    "export const d = (xs: readonly number[]): ReadonlySet<number> => xs.reduce((acc, x) => new Set([...acc, x]), new Set());\n",
    "export const e = (xs: readonly number[]): readonly number[] => {\n  let acc: readonly number[] = [];\n  for (const x of xs) acc = [...acc, x];\n  return acc;\n};\n",
  ])(
    "rejects copying an accumulator on every step: %s",
    async (text) => {
      expect(await rulesOf(text, source)).toContain("no-restricted-syntax");
    },
    30_000,
  );

  it("allows a linear single-pass reduce", async () => {
    const rules = await rulesOf(
      "export const total = (xs: readonly number[]): number => xs.reduce((sum, x) => sum + x, 0);\n",
      source,
    );
    expect(rules).not.toContain("no-restricted-syntax");
  }, 30_000);
});

describe.each(sources)("mutable state policy in %s", (source) => {
  it("allows a let inside a function without an exemption comment", async () => {
    const rules = await rulesOf(
      "export const total = (values: readonly number[]): number => {\n  let sum = 0;\n  for (const value of values) sum += value;\n  return sum;\n};\n",
      source,
    );
    expect(rules).not.toContain("no-restricted-syntax");
  }, 30_000);

  it.each([
    "let counter = 0;\nexport const next = (): number => ++counter;\n",
    "export let counter = 0;\n",
    "var counter = 0;\nexport const read = (): number => counter;\n",
  ])(
    "rejects module-level mutable state: %s",
    async (text) => {
      expect(await rulesOf(text, source)).toContain("no-restricted-syntax");
    },
    30_000,
  );

  it("rejects var inside a function", async () => {
    const rules = await rulesOf(
      "export const read = (): number => {\n  var value = 1;\n  return value;\n};\n",
      source,
    );
    expect(rules).toContain("no-var");
  }, 30_000);
});

describe.each(sources)("local mutation policy in %s", (source) => {
  it("allows loops and local arrays, maps and sets", async () => {
    const rules = await rulesOf(
      "export const collect = (xs: readonly number[]): readonly number[] => {\n  const out: number[] = [];\n  const seen = new Set<number>();\n  for (const x of xs) {\n    seen.add(x);\n    out.push(x);\n  }\n  return out;\n};\n",
      source,
    );
    expect(rules).not.toContain("functional/no-loop-statements");
    expect(rules).not.toContain("functional/immutable-data");
    expect(rules).not.toContain("no-restricted-syntax");
  }, 30_000);

  it("rejects assigning a parameter field", async () => {
    const rules = await rulesOf(
      "export const bump = (item: { count: number }): number => {\n  item.count += 1;\n  return item.count;\n};\n",
      source,
    );
    expect(rules).toContain("no-param-reassign");
  }, 30_000);
});
