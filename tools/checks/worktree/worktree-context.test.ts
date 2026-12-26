import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { runPushChecks } from "../check-push.ts";
import { findRoot, readWorktreeStatus, runGit } from "../git-context.ts";
import { createGitRepo, git, writeFile } from "./git-repo.fixture.ts";

const FILE = "entry.txt";
const CLEAN = "committed\n";
const DIRTY = "modified\n";

const createRepo = (): { readonly root: string; readonly base: string } =>
  createGitRepo("git-context-fixture-", [[FILE, CLEAN]]);

const cleanStatus = { ok: true, staged: [], unstaged: [], untracked: [] };

function assertProblem(root: string, expected: string): void {
  const result = readWorktreeStatus(root);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toContain(expected);
}

function temporaryContext(): string {
  return mkdtempSync(join(tmpdir(), "alternate-context-fixture-"));
}

test("rejects a clean alternative index when the ordinary index has a staged change", () => {
  const { root, base } = createRepo();
  const alternate = temporaryContext();
  const index = join(alternate, "index");
  try {
    const result = spawnSync("/usr/bin/git", ["-C", root, "read-tree", base], {
      env: { ...process.env, GIT_INDEX_FILE: index },
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    writeFile(root, FILE, DIRTY);
    git(root, ["add", FILE]);
    writeFile(root, FILE, CLEAN);
    expect(readWorktreeStatus(root)).toMatchObject({
      staged: [FILE],
      unstaged: [FILE],
    });
    vi.stubEnv("GIT_INDEX_FILE", index);
    assertProblem(root, "Git context");
  } finally {
    vi.unstubAllEnvs();
    rmSync(alternate, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects an alternative worktree before root discovery or status", () => {
  const { root } = createRepo();
  const alternate = temporaryContext();
  const previous = process.cwd();
  try {
    writeFile(root, FILE, DIRTY);
    writeFile(alternate, FILE, CLEAN);
    expect(readWorktreeStatus(root)).toMatchObject({ unstaged: [FILE] });
    process.chdir(root);
    vi.stubEnv("GIT_DIR", join(root, ".git"));
    vi.stubEnv("GIT_WORK_TREE", alternate);
    expect(() => findRoot()).toThrow(/Git context/u);
    assertProblem(root, "Git context");
  } finally {
    process.chdir(previous);
    vi.unstubAllEnvs();
    rmSync(alternate, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("accepts per-command Git configuration when the effective paths are unchanged", () => {
  const { root } = createRepo();
  const previous = process.cwd();
  try {
    process.chdir(root);
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "user.name");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "Synthetic Fixture");
    expect(findRoot()).toBe(realpathSync(root));
    expect(readWorktreeStatus(root)).toEqual(cleanStatus);
  } finally {
    process.chdir(previous);
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

test("refuses an unknown or missing explicit index path", () => {
  const { root } = createRepo();
  const alternate = temporaryContext();
  try {
    vi.stubEnv("GIT_INDEX_FILE", join(alternate, "missing"));
    expect(readWorktreeStatus(root)).toMatchObject({ ok: false });
  } finally {
    vi.unstubAllEnvs();
    rmSync(alternate, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("retains the staged mode check and both hidden index flag checks", () => {
  const { root, base } = createRepo();
  try {
    git(root, ["update-index", "--chmod=+x", FILE]);
    expect(readWorktreeStatus(root)).toMatchObject({ staged: [FILE] });
    git(root, ["reset", "--hard", base]);
    for (const [enable, disable] of [
      ["--assume-unchanged", "--no-assume-unchanged"],
      ["--skip-worktree", "--no-skip-worktree"],
    ] as const) {
      git(root, ["update-index", enable, FILE]);
      writeFile(root, FILE, DIRTY);
      assertProblem(root, "index flags");
      git(root, ["update-index", disable, FILE]);
      git(root, ["reset", "--hard", base]);
    }
    expect(readWorktreeStatus(root)).toEqual(cleanStatus);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("follows core.fileMode for the execute permission and still compares the bytes", () => {
  const { root } = createRepo();
  try {
    chmodSync(join(root, FILE), 0o755);
    expect(readWorktreeStatus(root)).toMatchObject({ unstaged: [FILE] });
    git(root, ["config", "core.fileMode", "false"]);
    expect(readWorktreeStatus(root)).toEqual(cleanStatus);
    writeFile(root, FILE, DIRTY);
    expect(readWorktreeStatus(root)).toMatchObject({ unstaged: [FILE] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("accepts the default linked worktree with equivalent explicit Git paths", async () => {
  const { root, base } = createRepo();
  const alternate = temporaryContext();
  const linked = join(alternate, "linked");
  const previous = process.cwd();
  try {
    git(root, ["worktree", "add", "--detach", linked, base]);
    process.chdir(linked);
    expect(findRoot()).toBe(realpathSync(linked));
    expect(readWorktreeStatus(linked)).toEqual(cleanStatus);
    const gitDir = runGit(linked, ["rev-parse", "--absolute-git-dir"]);
    const index = runGit(linked, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
    expect(gitDir.ok && index.ok).toBe(true);
    vi.stubEnv("GIT_DIR", gitDir.stdout);
    vi.stubEnv("GIT_WORK_TREE", linked);
    vi.stubEnv("GIT_INDEX_FILE", index.stdout);
    expect(findRoot()).toBe(realpathSync(linked));
    expect(readWorktreeStatus(linked)).toEqual(cleanStatus);
    const run = vi.fn(() => Promise.resolve({ passed: [], failed: [], skipped: [] }));
    const update = `HEAD ${base} refs/heads/topic ${"0".repeat(40)}`;
    expect(await runPushChecks(linked, ["--push-refs", update], { run })).toBe(0);
    expect(run).toHaveBeenCalledOnce();
  } finally {
    process.chdir(previous);
    vi.unstubAllEnvs();
    rmSync(alternate, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("compares the original commit even when the replacement looks clean", () => {
  const { root, base } = createRepo();
  try {
    writeFile(root, FILE, DIRTY);
    git(root, ["add", FILE]);
    git(root, ["commit", "-m", "second fixture"]);
    const head = runGit(root, ["rev-parse", "HEAD"]).stdout;
    git(root, ["replace", head, base]);
    git(root, ["reset", "--hard", head]);
    expect(runGit(root, ["rev-parse", "HEAD"]).stdout).toBe(head);
    expect(readWorktreeStatus(root)).toMatchObject({ staged: [FILE] });
    git(root, ["--no-replace-objects", "reset", "--hard", head]);
    expect(readWorktreeStatus(root)).toEqual(cleanStatus);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reports an intent-to-add index entry that cached diff alone omits", () => {
  const { root } = createRepo();
  const extra = "new-entry.txt";
  try {
    writeFile(root, extra, DIRTY);
    git(root, ["add", "-N", extra]);
    expect(runGit(root, ["diff", "--cached", "--name-only", "HEAD"]).stdout).toBe("");
    expect(readWorktreeStatus(root)).toMatchObject({ staged: [extra] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
