import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  fixtureGit,
  makeRepo,
  REAL_GIT_TIMEOUT_MS,
  tempDir,
  writeRepoFile,
} from "./git-discovery.adapter.fixture.js";
import { gitHeadSha, listTrackedFiles, worktreeStatus } from "./git-discovery.adapter.js";

describe("gitHeadSha", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("returns the sha of HEAD in a committed repo", async () => {
    const dir = await makeRepo({ "a.ts": "export const a = 1;\n" });
    const head = await gitHeadSha(dir);
    expect(head).toBe((await fixtureGit(dir, ["rev-parse", "HEAD"])).trim());
    expect(head).toMatch(/^[0-9a-f]{40}$/);
  });

  it("moves when HEAD moves — drift stays visible on a clean worktree", async () => {
    const dir = await makeRepo({ "a.ts": "v1\n" });
    const before = await gitHeadSha(dir);
    writeRepoFile(dir, "a.ts", "v2\n");
    await fixtureGit(dir, ["add", "a.ts"]);
    await fixtureGit(dir, ["commit", "--quiet", "-m", "change"]);
    const after = await gitHeadSha(dir);
    expect(after).not.toBe(before);
  });

  it("returns undefined outside a git repository", async () => {
    expect(await gitHeadSha(tempDir())).toBeUndefined();
  });

  it("returns undefined on an unborn branch — repo with no commits", async () => {
    const dir = tempDir();
    await fixtureGit(dir, ["init", "--quiet", "-b", "main"]);
    expect(await gitHeadSha(dir)).toBeUndefined();
  });
});

describe("worktreeStatus", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("compares nested-target modifications and deletions in target-relative paths", async () => {
    const dir = await makeRepo({
      "nested target/a.ts": "a",
      "nested target/b.ts": "b",
      "a.ts": "outside",
    });
    writeRepoFile(dir, "nested target/a.ts", "edited");
    rmSync(join(dir, "nested target/b.ts"));
    writeRepoFile(dir, "a.ts", "outside edited");
    const status = await worktreeStatus(join(dir, "nested target"), ["a.ts", "b.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: ["b.ts"],
      filesModified: ["a.ts"],
    });
  });
  it("never rewrites the index while checking drift (no optional locks)", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    // Stale stat data on a clean file makes a plain `git status` refresh
    // and rewrite .git/index; a killed git would leave index.lock behind.
    const past = new Date(Date.now() - 3_600_000);
    utimesSync(join(dir, "a.ts"), past, past);
    const before = readFileSync(join(dir, ".git", "index"));
    await worktreeStatus(dir, ["a.ts"]);
    expect(readFileSync(join(dir, ".git", "index")).equals(before)).toBe(true);
    expect(existsSync(join(dir, ".git", "index.lock"))).toBe(false);
  });
});

describe("worktreeStatus (part 2)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("reports no drift when the index and worktree match the stored set", async () => {
    const dir = await makeRepo({ "src/a.ts": "1\n", "src/b.ts": "2\n" });
    const status = await worktreeStatus(dir, ["src/a.ts", "src/b.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: [],
    });
  });
  it("sorts drift lists by UTF-16 code unit, not by the host collation", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    writeRepoFile(dir, "\u00E4.txt", "x\n");
    writeRepoFile(dir, "z.txt", "x\n");
    // The added set comes from the index: stage the two new paths first.
    await fixtureGit(dir, ["add", "\u00E4.txt", "z.txt"]);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(status.filesAdded).toEqual(["z.txt", "\u00E4.txt"]);
  });
  it("flags an unstaged edit of a stored path as modified", async () => {
    const dir = await makeRepo({ "a.ts": "1\n", "b.ts": "2\n" });
    writeRepoFile(dir, "a.ts", "changed\n");
    const status = await worktreeStatus(dir, ["a.ts", "b.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: ["a.ts"],
    });
  });
});

describe("worktreeStatus (part 3)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("flags a staged edit of a stored path as modified", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    writeRepoFile(dir, "a.ts", "changed\n");
    await fixtureGit(dir, ["add", "a.ts"]);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(status.filesModified).toEqual(["a.ts"]);
  });
  it("flags a worktree-deleted stored path as removed while it stays in the index", async () => {
    const dir = await makeRepo({ "a.ts": "1\n", "b.ts": "2\n" });
    rmSync(join(dir, "a.ts"));
    const status = await worktreeStatus(dir, ["a.ts", "b.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: ["a.ts"],
      filesModified: [],
    });
  });
});

describe("worktreeStatus (part 4)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("flags a committed deletion as removed via stored ∖ index", async () => {
    const dir = await makeRepo({ "a.ts": "1\n", "b.ts": "2\n" });
    await fixtureGit(dir, ["rm", "--quiet", "a.ts"]);
    await fixtureGit(dir, ["commit", "--quiet", "-m", "drop a"]);
    const status = await worktreeStatus(dir, ["a.ts", "b.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: ["a.ts"],
      filesModified: [],
    });
  });
  it("never runs clean/process filters that the target's .git/config defines", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    const marker = join(tempDir(), "filter-ran");
    writeRepoFile(dir, ".gitattributes", "* filter=evil\n");
    await fixtureGit(dir, ["config", "filter.evil.clean", `touch ${marker}; cat`]);
    await fixtureGit(dir, ["config", "filter.evil.process", `touch ${marker}`]);
    // A stat-dirty file makes git status re-hash it through the filter.
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "a.ts"), future, future);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(existsSync(marker)).toBe(false);
    expect(status.filesModified).toEqual([]);
  });
});

describe("worktreeStatus (part 5)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("keeps working on a required filter (git-lfs style) without running it", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    const marker = join(tempDir(), "filter-ran");
    writeRepoFile(dir, ".gitattributes", "* filter=lfs\n");
    await fixtureGit(dir, ["config", "filter.lfs.clean", `touch ${marker}; cat`]);
    await fixtureGit(dir, ["config", "filter.lfs.required", "true"]);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "a.ts"), future, future);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(existsSync(marker)).toBe(false);
    expect(status.filesRemoved).toEqual([]);
  });
  it("fails closed on a filter name that -c cannot express (contains =)", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    const marker = join(tempDir(), "filter-ran");
    writeRepoFile(dir, ".gitattributes", "* filter=a=b\n");
    await fixtureGit(dir, ["config", "filter.a=b.clean", `touch ${marker}; cat`]);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "a.ts"), future, future);
    await expect(worktreeStatus(dir, ["a.ts"])).rejects.toMatchObject({
      code: "git-status-failed",
    });
    expect(existsSync(marker)).toBe(false);
  });
});

describe("worktreeStatus (part 6)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("never runs filters that a submodule's own config defines", async () => {
    const sub = await makeRepo({
      "s.ts": "s\n",
      ".gitattributes": "* filter=x\n",
    });
    const dir = await makeRepo({ "a.ts": "1\n" });
    await fixtureGit(dir, [
      "-c",
      "protocol.file.allow=always",
      "submodule",
      "add",
      "--quiet",
      sub,
      "sm",
    ]);
    await fixtureGit(dir, ["commit", "--quiet", "-m", "add sm"]);
    const marker = join(tempDir(), "filter-ran");
    await fixtureGit(join(dir, "sm"), ["config", "filter.x.clean", `touch ${marker}; cat`]);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "sm", "s.ts"), future, future);
    await worktreeStatus(dir, ["a.ts", "sm"]);
    expect(existsSync(marker)).toBe(false);
  });
});

describe("worktreeStatus (part 7)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("ignores untracked files — they are outside the tracked set", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    writeFileSync(join(dir, "untracked.env"), "TOKEN=x\n", "utf8");
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: [],
    });
  });
  it("flags a staged addition as added via index ∖ stored", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    writeRepoFile(dir, "new.ts", "new\n");
    await fixtureGit(dir, ["add", "new.ts"]);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(status).toEqual({
      filesAdded: ["new.ts"],
      filesRemoved: [],
      filesModified: [],
    });
  });
});

describe("worktreeStatus (part 8)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("flags a committed addition as added", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    writeRepoFile(dir, "new.ts", "new\n");
    await fixtureGit(dir, ["add", "new.ts"]);
    await fixtureGit(dir, ["commit", "--quiet", "-m", "add new"]);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(status).toEqual({
      filesAdded: ["new.ts"],
      filesRemoved: [],
      filesModified: [],
    });
  });
  it("treats a staged rename as removed + added", async () => {
    const dir = await makeRepo({ "old.ts": "1\n", "keep.ts": "2\n" });
    await fixtureGit(dir, ["mv", "old.ts", "renamed.ts"]);
    const status = await worktreeStatus(dir, ["old.ts", "keep.ts"]);
    expect(status).toEqual({
      filesAdded: ["renamed.ts"],
      filesRemoved: ["old.ts"],
      filesModified: [],
    });
  });
});

describe("worktreeStatus (part 9)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("handles verbatim odd paths — cyrillic, spaces and a tab", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    const oddPath = "odd dir/файл\tname.ts";
    mkdirSync(dirname(join(dir, oddPath)), { recursive: true });
    writeRepoFile(dir, oddPath, "odd\n");
    await fixtureGit(dir, ["add", oddPath]);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(status.filesAdded).toEqual([oddPath]);
    expect(status.filesRemoved).toEqual([]);
    expect(status.filesModified).toEqual([]);
  });
  it("does not report false clean: committed drift keeps headSha moved", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    const storedPaths = ["a.ts"];
    const headThen = await gitHeadSha(dir);
    writeRepoFile(dir, "a.ts", "2\n");
    await fixtureGit(dir, ["add", "a.ts"]);
    await fixtureGit(dir, ["commit", "--quiet", "-m", "post-scan change"]);
    const status = await worktreeStatus(dir, storedPaths);
    const headNow = await gitHeadSha(dir);
    // Path sets stay equal — committed content drift surfaces via HEAD.
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: [],
    });
    expect(headNow).not.toBe(headThen);
  });
});

describe("worktreeStatus (part 10)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("reports stored paths missing from a renamed worktree file", async () => {
    const dir = await makeRepo({ "old.ts": "1\n" });
    renameSync(join(dir, "old.ts"), join(dir, "moved.ts"));
    // Unstaged rename: old is ` D`, moved is untracked — removed, not added.
    const status = await worktreeStatus(dir, ["old.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: ["old.ts"],
      filesModified: [],
    });
  });
});

/** Two branches diverge on the same file; `git merge` exits non-zero on
 * the conflict and leaves unmerged stages 1-3 in the real index. */
const makeConflictedRepo = async (): Promise<string> => {
  const dir = await makeRepo({ "base.ts": "v1\n", "conflict.ts": "a\n" });
  await fixtureGit(dir, ["checkout", "-b", "side"]);
  writeRepoFile(dir, "conflict.ts", "side\n");
  await fixtureGit(dir, ["commit", "--quiet", "-am", "side change"]);
  await fixtureGit(dir, ["checkout", "main"]);
  writeRepoFile(dir, "conflict.ts", "main\n");
  await fixtureGit(dir, ["commit", "--quiet", "-am", "main change"]);
  await fixtureGit(dir, ["merge", "side"]).catch(() => undefined);
  return dir;
};

describe("conflicting index (real git)", { timeout: REAL_GIT_TIMEOUT_MS }, () => {
  it("collapses real unmerged stages 1-3 into one entry", async () => {
    const dir = await makeConflictedRepo();
    // Fixture sanity: the index really carries three stage records.
    const lsFiles = await fixtureGit(dir, ["ls-files", "-s", "-z"]);
    const stages = lsFiles
      .split("\0")
      .filter((rec) => rec.endsWith("\tconflict.ts"))
      .map((rec) => rec.split("\t")[0]?.split(" ")[2]);
    expect(stages).toEqual(["1", "2", "3"]);

    const entries = await listTrackedFiles(dir);
    expect(entries.map((entry) => entry.path)).toEqual(["base.ts", "conflict.ts"]);
    expect(entries.find((entry) => entry.path === "conflict.ts")?.mode).toBe(0o10_0644);
  });

  it("reports the conflicted path as modified in worktreeStatus (UU record)", async () => {
    const dir = await makeConflictedRepo();
    const status = await worktreeStatus(dir, ["base.ts", "conflict.ts"]);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: ["conflict.ts"],
    });
  });
});
