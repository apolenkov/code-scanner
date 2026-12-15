// Tests for demo run directory creation and safety.
import { access, lstat, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { createDemoRunDir } from "./demo-run-dir.js";

const PRIVATE_DIRECTORY_MODE = 0o700;
const PERMISSION_BITS = 0o777;

const tempRoot = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), "code-scanner-demo-dir-"));
  onTestFinished(async () => {
    await rm(path, { recursive: true, force: true });
  });
  return path;
};

describe("createDemoRunDir", () => {
  it("does not create the run root when dependency preflight fails", async () => {
    const root = await tempRoot();
    const runRoot = join(root, "examples", ".demo-work");

    await expect(
      createDemoRunDir(runRoot, () => Promise.reject(new Error("required dependency is missing"))),
    ).rejects.toThrow("required dependency is missing");
    await expect(access(runRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("creates unique runs and preserves every prior run", async () => {
    const root = await tempRoot();
    const runRoot = join(root, "examples", ".demo-work");
    await mkdir(runRoot, { recursive: true });
    const previous = join(runRoot, "previous-run");
    await mkdir(previous);

    const first = await createDemoRunDir(runRoot, () => Promise.resolve());
    const second = await createDemoRunDir(runRoot, () => Promise.resolve());

    expect(first).not.toBe(second);
    expect(await readdir(runRoot)).toEqual(
      expect.arrayContaining(["previous-run", basename(first), basename(second)]),
    );
    await expect(access(previous)).resolves.toBeUndefined();
    expect((await lstat(runRoot)).mode & PERMISSION_BITS).toBe(PRIVATE_DIRECTORY_MODE);
    expect((await lstat(first)).mode & PERMISSION_BITS).toBe(PRIVATE_DIRECTORY_MODE);
  });
});

describe("createDemoRunDir symlink safety", () => {
  it("does not write through a symlinked output root", async () => {
    const root = await tempRoot();
    const target = join(root, "outside");
    const runRoot = join(root, "examples", ".demo-work");
    await mkdir(target);
    await mkdir(join(root, "examples"));
    await symlink(target, runRoot, "dir");

    await expect(createDemoRunDir(runRoot, () => Promise.resolve())).rejects.toThrow(
      "demo output root must be a real directory",
    );
    expect(await readdir(target)).toEqual([]);
  });
});
