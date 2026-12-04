import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { afterAll, describe, expect, it, vi } from "vitest";

import { readFileItem } from "./file-source.adapter.js";
import type { ExecFileFn } from "./git-discovery.adapter.js";
import {
  GitDiscoveryError,
  gitHeadSha,
  listTrackedFiles,
  worktreeStatus,
} from "./git-discovery.adapter.js";
import { nodeExecFile } from "./git-exec.js";

const REPO_ROOT = "/repo";

const sha = (seed: string): string => seed.repeat(40).slice(0, 40);

/** A `git ls-files -s -z` record: "<mode> <sha> <stage>\t<path>\0". */
const record = (
  mode: string,
  hash: string,
  stage: number,
  path: string,
): string => `${mode} ${hash} ${stage}\t${path}`;

const execReturning = (stdout: string): ExecFileFn =>
  vi.fn<ExecFileFn>().mockResolvedValue({ stdout, stderr: "" });

const execFailing = (error: unknown): ExecFileFn =>
  vi.fn<ExecFileFn>().mockRejectedValue(error);

const errorOf = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.catch((error: unknown) => error);

describe("listTrackedFiles", () => {
  it("runs `git ls-files -s -z` via args array with the repo as cwd — no shell", async () => {
    const exec = execReturning("");
    await listTrackedFiles(REPO_ROOT, exec);
    expect(exec).toHaveBeenCalledWith(
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "ls-files",
        "-s",
        "-z",
      ],
      expect.objectContaining({ cwd: REPO_ROOT }),
    );
  });

  it("parses records into entries with octal modes and absolute paths", async () => {
    const stdout = `${record("100644", sha("a"), 0, "src/a.ts")}\0${record(
      "100755",
      sha("b"),
      0,
      "scripts/run.sh",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries).toEqual([
      {
        path: "src/a.ts",
        absPath: resolve(REPO_ROOT, "src/a.ts"),
        mode: 0o10_0644,
      },
      {
        path: "scripts/run.sh",
        absPath: resolve(REPO_ROOT, "scripts/run.sh"),
        mode: 0o10_0755,
      },
    ]);
  });

  it("keeps symlink (120000) and gitlink (160000) entries for caller-side skip verdicts", async () => {
    const stdout = `${record("120000", sha("c"), 0, "link.env")}\0${record(
      "160000",
      sha("d"),
      0,
      "vendor/sub",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => entry.mode)).toEqual([0o12_0000, 0o16_0000]);
  });

  it("preserves verbatim paths under -z: spaces, cyrillic, embedded tab", async () => {
    const stdout = `${record(
      "100644",
      sha("e"),
      0,
      "dir/my file.ts",
    )}\0${record("100644", sha("f"), 0, "docs/файл.md")}\0${record(
      "100644",
      sha("0"),
      0,
      "odd\tname.ts",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => entry.path)).toEqual([
      "dir/my file.ts",
      "docs/файл.md",
      "odd\tname.ts",
    ]);
  });

  it("collapses unmerged stages 1-3 of the same path into one entry", async () => {
    const stdout = `${record("100644", sha("1"), 1, "conflict.ts")}\0${record(
      "100644",
      sha("2"),
      2,
      "conflict.ts",
    )}\0${record("100644", sha("3"), 3, "conflict.ts")}\0${record(
      "100644",
      sha("4"),
      0,
      "clean.ts",
    )}\0`;
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => entry.path)).toEqual([
      "conflict.ts",
      "clean.ts",
    ]);
  });

  it("keeps a regular stage mode when stage 1 is a symlink or gitlink", async () => {
    const stdout = [
      record("120000", sha("1"), 1, "a.ts"),
      record("100644", sha("2"), 2, "a.ts"),
      record("160000", sha("1"), 1, "b.ts"),
      record("100755", sha("3"), 3, "b.ts"),
      record("120000", sha("1"), 1, "c.ts"),
      record("160000", sha("2"), 2, "c.ts"),
    ]
      .map((rec) => `${rec}\0`)
      .join("");
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(stdout));
    expect(entries.map((entry) => [entry.path, entry.mode])).toEqual([
      ["a.ts", 0o10_0644],
      ["b.ts", 0o10_0755],
      ["c.ts", 0o12_0000],
    ]);
  });

  it("returns an empty list for a repo with no tracked files", async () => {
    const entries = await listTrackedFiles(REPO_ROOT, execReturning(""));
    expect(entries).toEqual([]);
  });

  it("throws GitDiscoveryError 'git-not-found' when git cannot be spawned", async () => {
    const spawnError = Object.assign(new Error("spawn git ENOENT"), {
      code: "ENOENT",
    });
    const error = await errorOf(
      listTrackedFiles(REPO_ROOT, execFailing(spawnError)),
    );
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-not-found");
  });

  it("throws 'not-a-git-repository' when stderr says so", async () => {
    const gitError = Object.assign(new Error("git failed"), {
      code: 128,
      stderr:
        "fatal: not a git repository (or any of the parent directories): .git",
    });
    const error = await errorOf(
      listTrackedFiles(REPO_ROOT, execFailing(gitError)),
    );
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("not-a-git-repository");
  });

  it("throws 'git-ls-files-failed' on other non-zero exits", async () => {
    const gitError = Object.assign(new Error("git failed"), {
      code: 1,
      stderr: "fatal: some other git problem",
    });
    const error = await errorOf(
      listTrackedFiles(REPO_ROOT, execFailing(gitError)),
    );
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-ls-files-failed");
  });

  it("reports a real maxBuffer overflow as output overflow, not a timeout", async () => {
    // A real child: Node rejects with ERR_CHILD_PROCESS_STDIO_MAXBUFFER, not
    // the ENOBUFS a synthetic error shape would suggest (CS-AUD-23).
    const overflowing: ExecFileFn = (_file, _args, options) =>
      nodeExecFile(
        process.execPath,
        ["-e", 'process.stdout.write("x".repeat(4096))'],
        { ...options, cwd: tmpdir(), maxBuffer: 64 },
      );
    const error = await errorOf(listTrackedFiles(REPO_ROOT, overflowing));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-ls-files-failed");
    expect((error as GitDiscoveryError).message).toContain("output exceeded");
  });

  it("reports a killed-by-timeout exec as a timeout", async () => {
    const timeoutKill = Object.assign(new Error("git timed out"), {
      killed: true,
      signal: "SIGTERM",
      stderr: "",
    });
    const error = await errorOf(
      listTrackedFiles(REPO_ROOT, execFailing(timeoutKill)),
    );
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-ls-files-failed");
    expect((error as GitDiscoveryError).message).toContain("timed out");
  });

  it("throws 'git-output-unparseable' on a malformed record", async () => {
    const stdout = "not-a-ls-files-record\0";
    const error = await errorOf(
      listTrackedFiles(REPO_ROOT, execReturning(stdout)),
    );
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-output-unparseable");
  });
});

/* ── Synthetic-repo fixtures for gitHeadSha / worktreeStatus ──
 *
 * These exercise the real `nodeExecFile` path: `git init` in a temp dir,
 * then mutate the index/worktree. Fixture git runs under a pinned env
 * (identity + nulled user configs) so the developer's gitconfig cannot
 * change what `git commit` does. */

/** Same env allowlist the adapter enforces on children, plus pinned
 * identity and nulled user configs. */
const FIXTURE_ENV_KEYS = ["PATH", "HOME", "TMPDIR"] as const;

const FIXTURE_GIT_ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(
    FIXTURE_ENV_KEYS.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  ),
  GIT_AUTHOR_NAME: "Code Scanner Test",
  GIT_AUTHOR_EMAIL: "codescan-test@example.invalid",
  GIT_COMMITTER_NAME: "Code Scanner Test",
  GIT_COMMITTER_EMAIL: "codescan-test@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_SYSTEM: devNull,
};

const execFileAsync = promisify(execFile);
const GIT_BIN = "git";

/** Real-git fixture timeout: `git init/add/commit` inside tmpdir slows
 * down dramatically under host load — several tests crossed the 5s
 * default in CI soak runs. The suite-level option covers every test that
 * spawns a real repository; mocked-exec describes keep the default. */
const REAL_GIT_TIMEOUT_MS = 30_000;

const fixtureGit = async (
  cwd: string,
  args: readonly string[],
): Promise<string> => {
  const { stdout } = await execFileAsync(GIT_BIN, [...args], {
    cwd,
    env: FIXTURE_GIT_ENV,
    encoding: "utf8",
  });
  return stdout;
};

const createdDirs: string[] = [];

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-git-discovery-"));
  createdDirs.push(dir);
  return dir;
};

/** init + commit the given files; returns the repo root. */
const makeRepo = async (
  files: Readonly<Record<string, string>>,
): Promise<string> => {
  const dir = tempDir();
  await fixtureGit(dir, ["init", "--quiet", "-b", "main"]);
  for (const [path, text] of Object.entries(files)) {
    const abs = join(dir, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, "utf8");
  }
  await fixtureGit(dir, ["add", "-A"]);
  await fixtureGit(dir, ["commit", "--quiet", "-m", "fixture"]);
  return dir;
};

const writeRepoFile = (dir: string, path: string, text: string): void => {
  writeFileSync(join(dir, path), text, "utf8");
};

afterAll(() => {
  for (const dir of createdDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
    const status = await worktreeStatus(join(dir, "nested target"), [
      "a.ts",
      "b.ts",
    ]);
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
    await fixtureGit(dir, [
      "config",
      "filter.evil.clean",
      `touch ${marker}; cat`,
    ]);
    await fixtureGit(dir, ["config", "filter.evil.process", `touch ${marker}`]);
    // A stat-dirty file makes git status re-hash it through the filter.
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "a.ts"), future, future);
    const status = await worktreeStatus(dir, ["a.ts"]);
    expect(existsSync(marker)).toBe(false);
    expect(status.filesModified).toEqual([]);
  });

  it("keeps working on a required filter (git-lfs style) without running it", async () => {
    const dir = await makeRepo({ "a.ts": "1\n" });
    const marker = join(tempDir(), "filter-ran");
    writeRepoFile(dir, ".gitattributes", "* filter=lfs\n");
    await fixtureGit(dir, [
      "config",
      "filter.lfs.clean",
      `touch ${marker}; cat`,
    ]);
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
    await fixtureGit(dir, [
      "config",
      "filter.a=b.clean",
      `touch ${marker}; cat`,
    ]);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "a.ts"), future, future);
    await expect(worktreeStatus(dir, ["a.ts"])).rejects.toMatchObject({
      code: "git-status-failed",
    });
    expect(existsSync(marker)).toBe(false);
  });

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
    await fixtureGit(join(dir, "sm"), [
      "config",
      "filter.x.clean",
      `touch ${marker}; cat`,
    ]);
    const future = new Date(Date.now() + 60_000);
    utimesSync(join(dir, "sm", "s.ts"), future, future);
    await worktreeStatus(dir, ["a.ts", "sm"]);
    expect(existsSync(marker)).toBe(false);
  });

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

describe(
  "conflicting index (real git)",
  { timeout: REAL_GIT_TIMEOUT_MS },
  () => {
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
      expect(entries.map((entry) => entry.path)).toEqual([
        "base.ts",
        "conflict.ts",
      ]);
      expect(entries.find((entry) => entry.path === "conflict.ts")?.mode).toBe(
        0o10_0644,
      );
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
  },
);

describe("worktreeStatus porcelain parsing (mocked exec)", () => {
  /** Routes canned output by subcommand: ls-files → index, status → status. */
  const execRouting = (
    index: string,
    status: string,
    config = "",
  ): ExecFileFn =>
    vi.fn<ExecFileFn>().mockImplementation((_file, args) =>
      Promise.resolve({
        stdout: args.includes("--show-prefix")
          ? ""
          : args.includes("--porcelain=v1")
            ? status
            : args.includes("config")
              ? config
              : index,
        stderr: "",
      }),
    );

  it("runs ls-files -z and status --porcelain=v1 -z via args arrays", async () => {
    const exec = execRouting("", "");
    await worktreeStatus(REPO_ROOT, [], exec);
    expect(exec).toHaveBeenNthCalledWith(
      1,
      "git",
      ["--no-optional-locks", "-c", "core.fsmonitor=false", "ls-files", "-z"],
      expect.objectContaining({ cwd: REPO_ROOT }),
    );
    expect(exec).toHaveBeenNthCalledWith(
      2,
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "config",
        "--list",
        "--null",
        "--name-only",
      ],
      expect.objectContaining({ cwd: REPO_ROOT }),
    );
    expect(exec).toHaveBeenNthCalledWith(
      3,
      "git",
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=no",
        "--ignore-submodules=all",
      ],
      expect.objectContaining({ cwd: REPO_ROOT }),
    );
  });

  it("blanks every filter driver the config defines before git status", async () => {
    const exec = execRouting(
      "",
      "",
      "core.bare\0filter.lfs.clean\0filter.a.b.process\0filter.lfs.required\0",
    );
    await worktreeStatus(REPO_ROOT, [], exec);
    const statusArgs = vi.mocked(exec).mock.calls[2]?.[1] ?? [];
    for (const name of ["lfs", "a.b"]) {
      for (const key of ["clean", "smudge", "process"]) {
        expect(statusArgs).toContain(`filter.${name}.${key}=`);
      }
      expect(statusArgs).toContain(`filter.${name}.required=false`);
    }
    expect(statusArgs.indexOf("status")).toBeGreaterThan(
      statusArgs.indexOf("filter.a.b.process="),
    );
  });

  it("consumes the second NUL field of a rename record", async () => {
    const exec = execRouting(
      "renamed.ts\0keep.ts\0",
      "R  renamed.ts\0old.ts\0",
    );
    const status = await worktreeStatus(REPO_ROOT, ["old.ts", "keep.ts"], exec);
    expect(status).toEqual({
      filesAdded: ["renamed.ts"],
      filesRemoved: ["old.ts"],
      filesModified: [],
    });
  });

  it("flags a ` D` record as removed even though the path is still indexed", async () => {
    const exec = execRouting("gone.ts\0keep.ts\0", " D gone.ts\0");
    const status = await worktreeStatus(
      REPO_ROOT,
      ["gone.ts", "keep.ts"],
      exec,
    );
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: ["gone.ts"],
      filesModified: [],
    });
  });

  it("keeps a staged-modified path out of added when it is in the stored set", async () => {
    const exec = execRouting("a.ts\0", "M  a.ts\0");
    const status = await worktreeStatus(REPO_ROOT, ["a.ts"], exec);
    expect(status).toEqual({
      filesAdded: [],
      filesRemoved: [],
      filesModified: ["a.ts"],
    });
  });

  it("does not double-report a post-baseline path as modified", async () => {
    // Added after the scan, then edited in the worktree: `AM` record.
    const exec = execRouting("new.ts\0", "AM new.ts\0");
    const status = await worktreeStatus(REPO_ROOT, ["a.ts"], exec);
    expect(status).toEqual({
      filesAdded: ["new.ts"],
      filesRemoved: ["a.ts"],
      filesModified: [],
    });
  });

  it("throws 'git-output-unparseable' on a malformed status record", async () => {
    const exec = execRouting("a.ts\0", "garbage-without-xy-prefix\0");
    const error = await errorOf(worktreeStatus(REPO_ROOT, ["a.ts"], exec));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-output-unparseable");
  });

  it("maps a status failure to 'git-status-failed'", async () => {
    const gitError = Object.assign(new Error("git failed"), {
      code: 1,
      stderr: "fatal: status blew up",
    });
    const exec = vi
      .fn<ExecFileFn>()
      .mockImplementation((_file, args) =>
        args.includes("--porcelain=v1")
          ? Promise.reject(gitError)
          : Promise.resolve({ stdout: "a.ts\0", stderr: "" }),
      );
    const error = await errorOf(worktreeStatus(REPO_ROOT, ["a.ts"], exec));
    expect(error).toBeInstanceOf(GitDiscoveryError);
    expect((error as GitDiscoveryError).code).toBe("git-status-failed");
  });
});

describe(
  "symlink-vs-regular unmerged stages (real git)",
  { timeout: REAL_GIT_TIMEOUT_MS },
  () => {
    it("reads the regular file when stage 1 is a symlink and stages 2-3 are regular", async () => {
      const dir = await makeRepo({ "keep.ts": "k\n" });
      const text = "regular-content\n";
      writeRepoFile(dir, "conflict.txt", text);
      const hash = async (file: string): Promise<string> =>
        (await fixtureGit(dir, ["hash-object", "-w", file])).trim();
      const regular = await hash("conflict.txt");
      writeRepoFile(dir, "link-target", "outside-target");
      const linkBlob = await hash("link-target");
      const index = [
        `120000 ${linkBlob} 1\tconflict.txt`,
        `100644 ${regular} 2\tconflict.txt`,
        `100644 ${regular} 3\tconflict.txt`,
        "",
      ].join("\n");
      const child = execFileAsync(GIT_BIN, ["update-index", "--index-info"], {
        cwd: dir,
        env: FIXTURE_GIT_ENV,
      });
      child.child.stdin?.end(index);
      await child;

      const entries = await listTrackedFiles(dir);
      const found = entries.find((entry) => entry.path === "conflict.txt");
      expect(found?.mode).toBe(0o10_0644);
      if (found === undefined) throw new Error("conflict.txt not listed");
      const result = await readFileItem(found, {
        maxFileBytes: 1024,
        rootDir: dir,
      });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.item.text).toBe(text);
    });
  },
);
