// Tests for demo path anchoring and fixture size.
import { access } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  DEMO_DOMAIN_FILE,
  DEMO_EXPECTED_FILE_COUNT,
  DEMO_ROOT,
  DEMO_WORK_ROOT,
} from "./demo-paths.js";
import { listDemoFixturePaths } from "./fixture/demo-git.js";

describe("demo paths", () => {
  it("anchors every path at the repository root", async () => {
    await expect(access(join(DEMO_ROOT, "package.json"))).resolves.toBeUndefined();
    await expect(access(DEMO_DOMAIN_FILE)).resolves.toBeUndefined();
    expect(DEMO_WORK_ROOT).toBe(join(DEMO_ROOT, "examples/.demo-work"));
  });

  it("declares the size of the checked-in fixture corpus", async () => {
    expect(await listDemoFixturePaths()).toHaveLength(DEMO_EXPECTED_FILE_COUNT);
  });
});
