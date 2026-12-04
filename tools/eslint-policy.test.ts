import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Independent import probes need not walk external dependency graphs. The
// real TSX-cycle probe below uses the unmodified production configuration.
const eslint = new ESLint({
  overrideConfig: [{ rules: { "import-x/no-cycle": "off" } }],
});
const cycleLint = new ESLint();
const guard = new ESLint({
  overrideConfigFile: "eslint-config/suppression-guard.ts",
  allowInlineConfig: false,
});
const domain = "packages/core/src/domain/finding.ts";
const application = "packages/core/src/application/scan-types.ts";
const restriction = "@typescript-eslint/no-restricted-imports";

async function ruleIds(
  text: string,
  filePath: string,
  engine: ESLint = eslint,
): Promise<(string | null)[]> {
  const results = await engine.lintText(text, { filePath });
  expect(
    results.flatMap((result) =>
      result.messages.filter((message) => message.fatal),
    ),
  ).toEqual([]);
  return results.flatMap((result) =>
    result.messages.map((message) => message.ruleId),
  );
}

// The first lintText call builds the type-aware ESLint program; on the shared
// CI runner under v8 coverage it exceeded 30 s (job 3206659), hence 90 s.
describe("architecture lint policy", { timeout: 90_000 }, () => {
  it.each([
    [domain, 'export { readFileSync } from "node:fs";'],
    [domain, 'export type { Stats } from "node:fs";'],
    [domain, 'export { readFileSync } from "fs";'],
    [domain, 'export { z } from "zod";'],
    [application, 'export { readFileSync } from "node:fs/promises";'],
    [application, 'export { spawn } from "node:child_process";'],
    [application, 'export { createRequire } from "node:module";'],
    [application, 'export { createRequire } from "module";'],
    [application, 'export { env } from "process";'],
    [application, 'export { DatabaseSync } from "node:sqlite";'],
    [application, 'export type { Module } from "node:module";'],
    [application, 'export { normalizeAll } from "@codescan/core";'],
    [
      "packages/core/src/domain/finding.test.ts",
      'export { readFileSync } from "node:fs";',
    ],
  ])("rejects forbidden imports in %s: %s", async (filePath, text) => {
    expect(await ruleIds(text, filePath)).toContain(restriction);
  });

  it("allows domain-relative modules and its test runner", async () => {
    expect(
      await ruleIds(
        'export { describe } from "vitest";',
        "packages/core/src/domain/finding.test.ts",
      ),
    ).not.toContain(restriction);
    expect(
      await ruleIds('export { sha256 } from "./sha256.js";', domain),
    ).not.toContain(restriction);
  });

  it("allows application-local ports and its test runner", async () => {
    expect(
      await ruleIds('export { cacheKey } from "./cache.port.js";', application),
    ).not.toContain(restriction);
    expect(
      await ruleIds(
        'export { describe } from "vitest";',
        "packages/core/src/application/scan-config.test.ts",
      ),
    ).not.toContain(restriction);
  });

  it("allows application imports from its domain layer", async () => {
    expect(
      await ruleIds(
        'export type { Finding } from "../domain/finding.js";',
        application,
      ),
    ).not.toContain(restriction);
  });

  it.each([
    'export { readFileSync } from "node:fs";',
    'export { createRequire } from "node:module";',
    'export { createRequire } from "module";',
    'export { performance } from "node:perf_hooks";',
  ])("allows platform imports in infrastructure: %s", async (text) => {
    expect(
      await ruleIds(
        text,
        "packages/core/src/infrastructure/git-discovery.adapter.ts",
      ),
    ).not.toContain(restriction);
  });

  it.each([
    "process.env",
    "globalThis.process.env",
    "global.process.env",
    "globalThis.fetch('https://example.test')",
    "require('node:fs')",
    "globalThis.crypto",
    "module",
  ])("rejects ambient platform access: %s", async (text) => {
    expect(
      await ruleIds(`export const value = ${text};`, application),
    ).toContain("no-restricted-globals");
  });

  it("rejects runtime cycles in TSX modules", async () => {
    expect(
      await ruleIds(
        'import * as main from "./main.js";\nexport { main };',
        "apps/dashboard/src/app.tsx",
        cycleLint,
      ),
    ).toContain("import-x/no-cycle");
  });

  it("rejects unused native JavaScript bindings", async () => {
    expect(
      await ruleIds("const unused = 42;", "tools/lang-check.mjs"),
    ).toContain("no-unused-vars");
  });
});

describe("lint suppression policy", { timeout: 90_000 }, () => {
  it.each([
    "// @ts-ignore -- bypass type validation\nexport const value: string = 42;",
    "// @ts-nocheck\nexport const value: string = 42;",
    "// @ts-expect-error -- hide a production type error\nexport const value: string = 42;",
  ])("rejects production type suppressions: %s", async (text) => {
    expect(await ruleIds(text, domain, guard)).toContain(
      "@typescript-eslint/ban-ts-comment",
    );
  });
  it("retains explained negative type assertions only in tests", async () => {
    const text =
      "// @ts-expect-error -- verifies rejection of an invalid string assignment\nexport const value: string = 42;";
    expect(
      await ruleIds(text, "packages/core/src/domain/finding.test.ts", guard),
    ).not.toContain("@typescript-eslint/ban-ts-comment");
    expect(
      await ruleIds(
        "// @ts-expect-error\nexport const value: string = 42;",
        "packages/core/src/domain/finding.test.ts",
        guard,
      ),
    ).toContain("@typescript-eslint/ban-ts-comment");
  });
  it("rejects a type suppression hidden behind an ESLint exception", async () => {
    const text =
      "// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- bypass\n// @ts-ignore -- hide a compiler error\nexport const value: string = 42;";
    const ids = await ruleIds(text, domain, guard);
    expect(ids).toContain("@typescript-eslint/ban-ts-comment");
    expect(ids).toContain(
      "@eslint-community/eslint-comments/no-restricted-disable",
    );
  });
  it.each([
    'export const platform = import("node:fs");',
    'export type Platform = typeof import("node:fs");',
    'export type Platform = typeof import("../infrastructure/cache.adapter.js");',
  ])("rejects imports that bypass static declarations: %s", async (text) => {
    expect(await ruleIds(text, domain)).toContain("no-restricted-syntax");
    expect(await ruleIds(text, domain, guard)).toContain(
      "no-restricted-syntax",
    );
  });
  it.each([
    [
      "packages/core/src/domain/finding.test.ts",
      'export const platform = import("./sha256.js");',
    ],
    [
      "packages/core/src/domain/finding.test.ts",
      'export type Platform = typeof import("./sha256.js");',
    ],
    [
      "packages/core/src/application/scan-config.test.ts",
      'export const platform = import("./cache.port.js");',
    ],
    [
      "packages/core/src/application/scan-config.test.ts",
      'export type Platform = typeof import("./cache.port.js");',
    ],
  ])(
    "keeps core test imports statically checked in %s: %s",
    async (filePath, text) => {
      for (const engine of [eslint, guard]) {
        expect(await ruleIds(text, filePath, engine)).toContain(
          "no-restricted-syntax",
        );
      }
    },
  );

  it("does not let a counter exception hide a dynamic import", async () => {
    const text =
      '// eslint-disable-next-line no-restricted-syntax -- bounded lifecycle assignment\nlet platform = import("node:fs"); platform = import("node:fs");\nexport { platform };';
    expect(await ruleIds(text, application, guard)).toContain(
      "no-restricted-syntax",
    );
  });
  it("rejects inline rule configuration", async () => {
    expect(
      await ruleIds(
        '/* eslint @typescript-eslint/no-restricted-imports: "off" */\nexport { readFileSync } from "node:fs";',
        domain,
      ),
    ).toContain("@eslint-community/eslint-comments/no-use");
  });

  it("rejects suppressing type safety", async () => {
    expect(
      await ruleIds(
        "// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bypass\nexport type Value = any;",
        domain,
      ),
    ).toContain("@eslint-community/eslint-comments/no-restricted-disable");
  });

  it("requires a reason for a permitted local exception", async () => {
    expect(
      await ruleIds(
        "// eslint-disable-next-line no-restricted-syntax\nlet count = 0;\ncount += 1;\nexport { count };",
        application,
      ),
    ).toContain("@eslint-community/eslint-comments/require-description");
  });

  it("retains a reasoned local accumulator exception", async () => {
    const ids = await ruleIds(
      "// eslint-disable-next-line no-restricted-syntax -- bounded counter for streamed chunks\nlet count = 0;\ncount += 1;\nexport { count };",
      application,
    );
    expect(ids).not.toContain(
      "@eslint-community/eslint-comments/no-restricted-disable",
    );
    expect(ids).not.toContain(
      "@eslint-community/eslint-comments/require-description",
    );
    expect(ids).not.toContain("no-restricted-syntax");
  });

  it.each([
    '/* eslint @eslint-community/eslint-comments/no-use: "off", @typescript-eslint/no-explicit-any: "off" */\nexport type Value = any;',
    "/* eslint-disable @eslint-community/eslint-comments/no-restricted-disable, @typescript-eslint/no-explicit-any -- bypass */\nexport type Value = any;",
    "/* eslint-disable @eslint-community/eslint-comments/no-restricted-disable -- bypass */\n/* eslint-disable -- bypass */\nexport type Value = any;",
  ])("rejects attempts to disable the independent guard: %s", async (text) => {
    const ids = await ruleIds(text, domain, guard);
    expect(
      ids.some((id) => id?.startsWith("@eslint-community/eslint-comments/")),
    ).toBe(true);
  });
});
