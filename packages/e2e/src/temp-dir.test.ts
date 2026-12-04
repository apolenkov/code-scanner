import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "./temp-dir.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(removeTempDir));
});

const hostRoot = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "witness-fixture-"));
  roots.push(root);
  return root;
};
const witness = (root: string) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./temp-dir.ts", import.meta.url))],
    {
      env: { PATH: process.env.PATH, TMPDIR: root },
      encoding: "utf8",
    },
  );

describe("e2e leftover witness", () => {
  it.each(["codescan-e2e-crashed", "code-scanner-scale-crashed"])(
    "reports %s inside a crashed Vitest sandbox",
    async (name) => {
      const root = await hostRoot();
      const path = join(root, "codescan-test-root-crashed", "tmp", name);
      await mkdir(path, { recursive: true });
      const result = witness(root);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(path);
    },
  );
  it("reports direct leftovers and ignores clean sandboxes and foreign directories", async () => {
    const root = await hostRoot();
    await mkdir(join(root, "codescan-test-root-clean", "tmp", "foreign"), {
      recursive: true,
    });
    expect(witness(root).status).toBe(0);
    const path = join(root, "codescan-e2e-direct");
    await mkdir(path);
    const result = witness(root);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(path);
  });
  it("does not follow sandbox or tmp symlinks outside the host root", async () => {
    const root = await hostRoot();
    const outside = await hostRoot();
    await mkdir(join(outside, "tmp", "codescan-e2e-external"), {
      recursive: true,
    });
    await symlink(outside, join(root, "codescan-test-root-link"));
    await mkdir(join(root, "codescan-test-root-real"));
    await symlink(
      join(outside, "tmp"),
      join(root, "codescan-test-root-real", "tmp"),
    );
    expect(witness(root).status).toBe(0);
  });
});
