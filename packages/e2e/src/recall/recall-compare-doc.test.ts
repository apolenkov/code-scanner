// The evidence page of the comparison names what a reader needs to repeat it
// (OpenSpec change scanner-comparison, capability recall-corpus). The
// numbers on it are checked against a real run by recall-compare.test.ts.

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import { RECALL_DEFAULT_SEED } from "./recall-corpus.js";

const PAGE = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../docs/evidence/scanner-comparison.md",
);

describe("docs/evidence/scanner-comparison.md", () => {
  let page = "";

  beforeAll(async () => {
    page = await readFile(PAGE, "utf8");
  });

  it("names the version of both tools", () => {
    expect(page).toMatch(/gitleaks \d+\.\d+\.\d+/);
    expect(page).toMatch(/trufflehog \d+\.\d+\.\d+/);
  });

  it("names the seed and the command that repeats the measurement", () => {
    expect(page).toContain(RECALL_DEFAULT_SEED);
    expect(page).toContain("pnpm --filter @codescan/e2e recall:compare");
  });

  it("states its limits", () => {
    expect(page).toContain("## Ограничения");
  });
});
