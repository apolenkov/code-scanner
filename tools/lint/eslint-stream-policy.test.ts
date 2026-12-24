// Tests for stream boundary lint policies.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const guard = new ESLint({
  overrideConfigFile: "eslint-config/suppression-guard.ts",
  allowInlineConfig: false,
});
const detector = "packages/detectors/src/agw/agw.detector.ts";

/** The rule skips a path that does not resolve, so a stale target would prove nothing. */
const expectSource = (filePath: string, target: string): void => {
  const source = join(dirname(filePath), target).replace(/\.js$/u, ".ts");
  expect(existsSync(source), source).toBe(true);
};

const ruleIds = async (text: string, filePath: string) => {
  const results = await eslint.lintText(text, { filePath });
  return results.flatMap((result) => result.messages.map((m) => m.ruleId));
};

describe("detector import expression policy", { timeout: 30_000 }, () => {
  it.each([
    'export type Platform = typeof import("../pi/pi.adapter.js");',
    'export const platform = import("../pi/pi.adapter.js");',
  ])("rejects imports that bypass stream boundaries: %s", async (text) => {
    await [eslint, guard].reduce(async (previous, engine) => {
      await previous;
      const results = await engine.lintText(text, { filePath: detector });
      expect(results.flatMap((result) => result.messages)).toEqual(
        expect.arrayContaining([expect.objectContaining({ ruleId: "no-restricted-syntax" })]),
      );
    }, Promise.resolve());
  });
});

describe("detector import expression exceptions", { timeout: 30_000 }, () => {
  it("does not let a local exception hide an inline type import", async () => {
    const results = await guard.lintText(
      '// eslint-disable-next-line no-restricted-syntax -- bypass stream boundaries\nexport type Platform = typeof import("../pi/pi.adapter.js");',
      { filePath: detector },
    );
    expect(results.flatMap((result) => result.messages)).toEqual(
      expect.arrayContaining([expect.objectContaining({ ruleId: "no-restricted-syntax" })]),
    );
  });

  it("retains static platform imports in detector adapters", async () => {
    const results = await eslint.lintText('export type { Stats } from "node:fs";', {
      filePath: detector,
    });
    expect(results.flatMap((result) => result.messages)).toEqual([]);
  });

  it("retains dynamic imports in the detector test contour", async () => {
    const results = await guard.lintText('export const platform = import("node:fs");', {
      filePath: "packages/detectors/src/agw/agw.detector.test.ts",
    });
    expect(results.flatMap((result) => result.messages)).toEqual([]);
  });
});

const blocksInlineTypeEscapesTest = (): void => {
  it.each([
    ["packages/detectors/scripts/copy-pi-assets.ts", "../../core/src/domain/finding/finding.js"],
    [
      "packages/detectors/src/agw/agw.detector.test.ts",
      "../../../core/src/domain/finding/finding.js",
    ],
  ])("blocks inline type escapes from %s to %s", async (filePath, target) => {
    await [eslint, guard].reduce(async (previous, engine) => {
      await previous;
      const results = await engine.lintText(
        `export type InternalFinding = import("${target}").Finding;`,
        { filePath },
      );
      const messages = results.flatMap((result) => result.messages);
      expect(messages.filter((message) => message.fatal)).toEqual([]);
      expect(messages.map((message) => message.ruleId)).toContain("no-restricted-syntax");
    }, Promise.resolve());
  });
};

const retainsPlatformImportsTest = (): void => {
  it("retains platform and public-facade type imports in tests", async () => {
    const filePath = "packages/detectors/src/agw/agw.detector.test.ts";
    await [eslint, guard].reduce(async (previous, engine) => {
      await previous;
      const results = await engine.lintText(
        'export type Platform = typeof import("node:fs");\nexport type Core = typeof import("@codescan/core");',
        { filePath },
      );
      const ids = results.flatMap((result) => result.messages.map((message) => message.ruleId));
      expect(ids).not.toContain("no-restricted-syntax");
      expect(ids).not.toContain("import-x/no-restricted-paths");
    }, Promise.resolve());
  });
};

describe("detector package boundaries", { timeout: 30_000 }, () => {
  blocksInlineTypeEscapesTest();
  retainsPlatformImportsTest();
});

describe("detector package relative escapes", { timeout: 30_000 }, () => {
  it.each([
    [detector, "../../../core/src/infrastructure/git-discovery/git-discovery.adapter.js"],
    [detector, "../../../../apps/cli/src/cli.js"],
    ["packages/detectors/src/index.ts", "../../core/src/application/ports/detector.port.js"],
    ["packages/detectors/src/shared/http-body.ts", "../../../core/src/domain/finding/finding.js"],
    [
      "packages/detectors/scripts/copy-pi-assets.ts",
      "../../core/src/infrastructure/git-discovery/git-discovery.adapter.js",
    ],
    [
      "packages/detectors/src/agw/agw.detector.test.ts",
      "../../../core/src/infrastructure/git-discovery/git-discovery.adapter.js",
    ],
  ])("rejects relative escapes from %s to %s", async (filePath, target) => {
    expectSource(filePath, target);
    const results = await eslint.lintText(`export * from "${target}";`, {
      filePath,
    });
    const messages = results.flatMap((result) => result.messages);
    expect(messages.filter((message) => message.fatal)).toEqual([]);
    expect(messages.map((message) => message.ruleId)).toContain("import-x/no-restricted-paths");
  });
});

describe("detector package public boundaries", { timeout: 30_000 }, () => {
  it.each([
    "@codescan/core",
    "../../../core/src/index.js",
    "../pi/index.js",
    "../shared/http-body.js",
  ])("allows the public boundary %s", async (target) => {
    if (target.startsWith(".")) expectSource(detector, target);
    const results = await eslint.lintText(`export * from "${target}";`, {
      filePath: detector,
    });
    expect(results.flatMap((result) => result.messages)).toEqual([]);
  });
});

describe("CLI folder restricted paths", { timeout: 30_000 }, () => {
  it.each([
    ['import "../ui/contract/dto.js";', "import-x/no-restricted-paths"],
    ['export * from "../ui/contract/dto.js";', "import-x/no-restricted-paths"],
    ['export const dto = import("../ui/contract/dto.js");', "import-x/no-restricted-paths"],
    ['export type Dto = import("../ui/contract/dto.js").ApiScanSummary;', "no-restricted-syntax"],
    [
      'import type Dto = require("../ui/contract/dto.js");\nexport type D = Dto.ApiScanSummary;',
      "no-restricted-syntax",
    ],
    [
      'import Dto = require("../ui/contract/dto.js");\nexport const d = Dto;',
      "no-restricted-syntax",
    ],
  ])("keeps central/ and pi/ out of ui/: %s", async (text, ruleId) => {
    await ["apps/cli/src/central/run.ts", "apps/cli/src/pi/key-env.ts"].reduce(
      async (previous, filePath) => {
        await previous;
        expect(await ruleIds(text, filePath)).toContain(ruleId);
      },
      Promise.resolve(),
    );
  });
});

describe("CLI folder allowed imports", { timeout: 30_000 }, () => {
  it("lets ui/ modules and central/ tests import ui/", async () => {
    await (
      [
        ['import "../contract/dto.js";', "apps/cli/src/ui/requests/api.ts"],
        ['import "../ui/contract/dto.js";', "apps/cli/src/central/history.test.ts"],
      ] as const
    ).reduce(async (previous, [text, filePath]) => {
      await previous;
      expect(await ruleIds(text, filePath)).not.toContain("import-x/no-restricted-paths");
    }, Promise.resolve());
  });
});

describe("CLI inline type under the suppression guard", { timeout: 30_000 }, () => {
  it.each([
    ["inline type", 'export type Dto = import("../ui/contract/dto.js").ApiScanSummary;'],
    ["import type = require()", 'import type Dto = require("../ui/contract/dto.js");'],
    ["import = require()", 'import Dto = require("../ui/contract/dto.js");'],
  ])("reports the %s even with an eslint-disable comment", async (_name, line) => {
    const results = await guard.lintText(
      `// eslint-disable-next-line no-restricted-syntax -- bypass\n${line}\n`,
      { filePath: "apps/cli/src/pi/key-env.ts" },
    );
    expect(results.flatMap((r) => r.messages.map((m) => m.ruleId))).toContain(
      "no-restricted-syntax",
    );
  });
});
