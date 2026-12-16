// Tests that the four security lint rules reject unsafe examples and accept safe ones.
import { resolve } from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const SAMPLE_PATH = "tools/docs-diagrams/security-rules.test.ts";
const eslint = new ESLint({ cwd: ROOT });

const CASES = [
  {
    ruleId: "security/detect-bidi-characters",
    bad: "export const label = 'left \u202E right';\n",
    good: "export const label = 'left right';\n",
  },
  {
    ruleId: "security/detect-eval-with-expression",
    bad: "export function run(input: string): unknown { return eval(input); }\n",
    good: "export const parsed: unknown = JSON.parse('{}');\n",
  },
  {
    ruleId: "security/detect-pseudoRandomBytes",
    bad: "import * as crypto from 'node:crypto';\nexport const token = crypto.pseudoRandomBytes(16);\n",
    good: "import { randomBytes } from 'node:crypto';\nexport const token = randomBytes(16);\n",
  },
  {
    ruleId: "security/detect-child-process",
    bad: "import { exec } from 'node:child_process';\nexport function run(command: string): void { exec(command); }\n",
    good: "import { execFile } from 'node:child_process';\nexport function run(): void { execFile('/usr/bin/echo', ['ok'], () => undefined); }\n",
  },
] as const;

const messagesFor = async (source: string) => {
  const [result] = await eslint.lintText(source, { filePath: SAMPLE_PATH });
  const messages = result?.messages ?? [];
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages;
};

const rejectsUnsafeExamples = (): void => {
  it.each(CASES)("$ruleId rejects the unsafe example", async ({ ruleId, bad }) => {
    const errors = (await messagesFor(bad)).filter((message) => message.ruleId === ruleId);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((message) => message.severity === 2)).toBe(true);
  });
};

const acceptsSafeExamples = (): void => {
  it.each(CASES)("$ruleId accepts the safe example", async ({ ruleId, good }) => {
    expect(await messagesFor(good), ruleId).toEqual([]);
  });
};

describe("security lint rules", { timeout: 90_000 }, () => {
  rejectsUnsafeExamples();
  acceptsSafeExamples();
});
