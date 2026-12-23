// Tests for Vitest test discovery exclusions.
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";
import { createVitest } from "vitest/node";

import { baseConfig } from "../../vitest.base.config.js";

it("discovers source tests without collecting Git metadata, dependencies or build output", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "vitest-discovery-")));
  try {
    await ["src", ".git", "node_modules", "dist"].reduce(async (previous, directory) => {
      await previous;
      await mkdir(join(root, directory));
      await writeFile(join(root, directory, "synthetic.test.ts"), "");
    }, Promise.resolve());
    const runner = await createVitest({ root, config: false, watch: false }, baseConfig);
    try {
      const specifications = await runner.globTestSpecifications();
      expect(specifications.map((specification) => specification.moduleId)).toEqual([
        join(root, "src", "synthetic.test.ts"),
      ]);
    } finally {
      await runner.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
