// Tests for demo fixture Git commits and path hashing.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import {
  createAfterDemoCommit,
  createBeforeDemoCommit,
  hashDemoPaths,
  listDemoFixturePaths,
} from "./demo-git.js";

const tempRoot = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), "code-scanner-demo-git-"));
  onTestFinished(async () => {
    await rm(path, { recursive: true, force: true });
  });
  return path;
};

const SHA_PATTERN = /^[0-9a-f]{40}$/;

describe("demo git fixture", () => {
  it("commits the before corpus, then a different after state", async () => {
    const repoDir = join(await tempRoot(), "repo");
    const paths = await listDemoFixturePaths();

    const beforeSha = await createBeforeDemoCommit(repoDir, paths);
    const afterSha = await createAfterDemoCommit(repoDir, paths);

    expect(beforeSha).toMatch(SHA_PATTERN);
    expect(afterSha).toMatch(SHA_PATTERN);
    expect(afterSha).not.toBe(beforeSha);
  });

  it("rejects a commit that does not hold exactly the expected paths", async () => {
    const repoDir = join(await tempRoot(), "repo");
    const paths = await listDemoFixturePaths();

    await expect(createBeforeDemoCommit(repoDir, paths.slice(1))).rejects.toThrow(
      "does not contain the fixed",
    );
  });

  it("reports what git printed when a command fails", async () => {
    const root = await tempRoot();
    const repoDir = join(root, "plain");
    const paths = await listDemoFixturePaths();
    // A copied corpus that was never initialised as a Git repository.
    await createBeforeDemoCommit(repoDir, paths);
    await rm(join(repoDir, ".git"), { recursive: true, force: true });

    await expect(createAfterDemoCommit(repoDir, paths)).rejects.toThrow(
      /^git add --all failed: .*\n/,
    );
  });
});

describe("hashDemoPaths", () => {
  it("hashes equal content equally and different content differently", async () => {
    const dir = await tempRoot();
    await (
      [
        ["a.txt", "same"],
        ["nested/b.txt", "same"],
        ["c.txt", "other"],
      ] as const
    ).reduce(async (previous, [path, text]) => {
      await previous;
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }, Promise.resolve());

    const hashes = await hashDemoPaths(dir, ["a.txt", "nested/b.txt", "c.txt"]);

    expect(hashes["a.txt"]).toBe(hashes["nested/b.txt"]);
    expect(hashes["a.txt"]).not.toBe(hashes["c.txt"]);
    expect(hashes["a.txt"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("fails when a listed path is missing", async () => {
    const dir = await tempRoot();

    await expect(hashDemoPaths(dir, ["missing.txt"])).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
