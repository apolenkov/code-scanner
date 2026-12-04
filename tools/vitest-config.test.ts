import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";

import baseConfig from "../vitest.base.config.js";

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
    for (const [index, { conditions, selected }] of cases.entries()) {
      const root = await realpath(
        await mkdtemp(join(tmpdir(), "vitest-resolution-")),
      );
      const packageDir = join(
        root,
        "node_modules",
        `synthetic-package-${index}`,
      );
      try {
        await mkdir(packageDir, { recursive: true });
        await writeFile(
          join(packageDir, "package.json"),
          JSON.stringify({
            name: `synthetic-package-${index}`,
            type: "module",
            exports: { ".": conditions },
          }),
        );
        for (const filename of ["source.ts", "node.js", "default.js"]) {
          await writeFile(
            join(packageDir, filename),
            'export const value = "synthetic";',
          );
        }
        const runner = await createVitest(
          { root, config: false, watch: false },
          baseConfig,
        );
        try {
          const resolved =
            await runner.vite.environments.ssr.pluginContainer.resolveId(
              `synthetic-package-${index}`,
              join(root, "consumer.test.ts"),
            );
          expect(resolved?.id).toBe(join(packageDir, selected));
        } finally {
          await runner.close();
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  });
});
