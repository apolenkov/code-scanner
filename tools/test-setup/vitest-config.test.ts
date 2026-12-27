// Tests for shared Vitest source-condition resolution.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";

import { baseConfig } from "../../vitest.base.config.js";

const writeSyntheticPackage = async (
  packageDir: string,
  index: number,
  conditions: Readonly<Record<string, string>>,
): Promise<void> => {
  await mkdir(packageDir, { recursive: true });
  await writeFile(
    join(packageDir, "package.json"),
    JSON.stringify({
      name: `synthetic-package-${String(index)}`,
      type: "module",
      exports: { ".": conditions },
    }),
  );
  await ["source.ts", "node.js", "default.js"].reduce(async (previous, filename) => {
    await previous;
    await writeFile(join(packageDir, filename), 'export const value = "synthetic";');
  }, Promise.resolve());
};

const checkResolutionCase = async (input: {
  readonly index: number;
  readonly conditions: Readonly<Record<string, string>>;
  readonly selected: string;
}): Promise<void> => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "vitest-resolution-")));
  const packageDir = join(root, "node_modules", `synthetic-package-${String(input.index)}`);
  try {
    await writeSyntheticPackage(packageDir, input.index, input.conditions);
    const runner = await createVitest({ root, config: false, watch: false }, baseConfig);
    try {
      const resolved = await runner.vite.environments.ssr.pluginContainer.resolveId(
        `synthetic-package-${String(input.index)}`,
        join(root, "consumer.test.ts"),
      );
      expect(resolved?.id).toBe(join(packageDir, input.selected));
    } finally {
      await runner.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

describe("shared test resolution", () => {
  it("prefers workspace source exports while retaining Node dependency resolution", async () => {
    const cases = [
      {
        conditions: { source: "./source.ts", default: "./default.js" },
        selected: "source.ts",
      },
      {
        conditions: { node: "./node.js", default: "./default.js" },
        selected: "node.js",
      },
    ];
    await cases.reduce(async (previous, testCase, index) => {
      await previous;
      await checkResolutionCase({
        index,
        conditions: testCase.conditions,
        selected: testCase.selected,
      });
    }, Promise.resolve());
  });
});

it("drops inherited Git variables without dropping ordinary test environment", () => {
  const config = new URL("../../vitest.base.config.ts", import.meta.url).href;
  const code = `import ${JSON.stringify(config)};
    console.log(JSON.stringify([process.env.GIT_DIR, process.env.GIT_TEST_SENTINEL,
      process.env.ORDINARY_TEST_SENTINEL]));`;
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: {
      GIT_DIR: "synthetic-dir",
      GIT_TEST_SENTINEL: "synthetic",
      ORDINARY_TEST_SENTINEL: "kept",
    },
  });
  expect(JSON.parse(output)).toEqual([null, null, "kept"]);
});
