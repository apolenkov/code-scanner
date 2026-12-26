import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

import type { PushRef } from "./push-refs.ts";
import { checkedGitRoot } from "./worktree/git-worktree-context.ts";
import { compareTrackedContents, compareTrackedIndex } from "./worktree/worktree-content.ts";

export interface GitResult {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ChangedFilesResult {
  readonly ok: boolean;
  readonly files: readonly string[];
  readonly error?: string;
}

export interface WorktreeStatus {
  readonly staged: readonly string[];
  readonly unstaged: readonly string[];
  readonly untracked: readonly string[];
}

interface WorktreeStatusFailure {
  readonly ok: false;
  readonly error: string;
  /** Git answered, but index flags hide tracked files; the error already says what to do. */
  readonly hiddenByFlags?: true;
}

export type WorktreeStatusResult = ({ readonly ok: true } & WorktreeStatus) | WorktreeStatusFailure;

const GIT_BIN = "/usr/bin/git";
const GIT_GREP_NO_MATCH = 1;
const DIFF_PATH_ARGS = ["--no-renames", "--name-only", "-z"] as const;
const NUL = "\0";
const FILE_ACCESS_PATTERN = String.raw`from ['"](node:)?fs(/promises)?['"]|import\.meta\.glob`;
const TEST_CODE = /\.test\.[cm]?tsx?$|\.fixtures?\.ts$|\/(?:tests|test-utils|test-support)\//u;

const gitArgs = (root: string): string[] => ["--no-replace-objects", "-C", root];

export const runGit = (root: string, args: readonly string[]): GitResult => {
  const result = spawnSync(GIT_BIN, [...gitArgs(root), ...args], {
    encoding: "utf8",
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  };
};

export const findRoot = (): string => checkedGitRoot(process.cwd());

export const readChangedFiles = (root: string, baseRef: string): ChangedFilesResult => {
  const result = spawnSync(
    GIT_BIN,
    [...gitArgs(root), "diff", ...DIFF_PATH_ARGS, `${baseRef}...HEAD`],
    {
      encoding: "utf8",
    },
  );
  if (result.status !== 0) {
    return { ok: false, files: [], error: result.stderr.trim() || "git diff failed" };
  }
  return { ok: true, files: result.stdout.split(NUL).filter((path) => path.length > 0) };
};

export const resolveCommit = (root: string, revision: string): string | undefined => {
  const result = runGit(root, ["rev-parse", "--verify", "--quiet", `${revision}^{commit}`]);
  return result.ok ? result.stdout : undefined;
};

export const hasOriginMain = (root: string): boolean =>
  runGit(root, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main^{commit}"]).ok;

const readGitPaths = (root: string, args: readonly string[]): ChangedFilesResult => {
  const result = spawnSync(GIT_BIN, [...gitArgs(root), ...args], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    return { ok: false, files: [], error: result.stderr.trim() || "git failed" };
  }
  return { ok: true, files: result.stdout.split(NUL).filter((path) => path.length > 0) };
};

const readUntracked = (root: string): ChangedFilesResult =>
  readGitPaths(root, ["ls-files", "--others", "--exclude-standard", "-z"]);

const hiddenIndexPaths = (root: string): ChangedFilesResult => {
  const listed = readGitPaths(root, ["ls-files", "-v", "-z"]);
  if (!listed.ok) return listed;
  // -v uses lowercase tags for assume-unchanged; S/s means skip-worktree.
  const files = listed.files
    .filter((entry) => /^[a-zS] /u.test(entry))
    .map((entry) => entry.slice(2));
  return { ok: true, files };
};

const worktreeContextProblem = (root: string): WorktreeStatusFailure | undefined => {
  try {
    if (checkedGitRoot(root) === realpathSync(root)) return undefined;
    return { ok: false, error: "not the ordinary Git worktree root" };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "cannot verify Git context",
    };
  }
};

const indexFlagProblem = (root: string): WorktreeStatusFailure | undefined => {
  const hidden = hiddenIndexPaths(root);
  if (!hidden.ok) return { ok: false, error: hidden.error ?? "cannot read index flags" };
  if (hidden.files.length === 0) return undefined;
  return {
    ok: false,
    error: `index flags (assume-unchanged or skip-worktree): ${hidden.files.join(", ")}; remove those flags and restore the tracked files`,
    hiddenByFlags: true,
  };
};

const compareWorktree = (root: string, commit: string): WorktreeStatusResult => {
  const tree = readGitPaths(root, ["ls-tree", "-r", "-z", commit]);
  if (!tree.ok) return { ok: false, error: tree.error ?? "cannot read tracked tree" };
  const index = readGitPaths(root, ["ls-files", "--stage", "-z"]);
  if (!index.ok) return { ok: false, error: index.error ?? "cannot read tracked index" };
  const staged = compareTrackedIndex(tree.files, index.files);
  const unstaged = readGitPaths(root, ["diff", ...DIFF_PATH_ARGS]);
  if (!unstaged.ok) return { ok: false, error: unstaged.error ?? "git diff failed" };
  const untracked = readUntracked(root);
  if (!untracked.ok) return { ok: false, error: untracked.error ?? "git ls-files failed" };
  const sources = untracked.files;
  // Already-dirty trees are refused without reading tracked content a second time.
  if ([staged, unstaged.files, sources].some((files) => files.length > 0)) {
    return { ok: true, staged, unstaged: unstaged.files, untracked: sources };
  }
  return {
    ok: true,
    staged: [],
    unstaged: compareTrackedContents(root, tree.files),
    untracked: [],
  };
};

export const readWorktreeStatus = (root: string, commit = "HEAD"): WorktreeStatusResult => {
  try {
    return worktreeContextProblem(root) ?? indexFlagProblem(root) ?? compareWorktree(root, commit);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "cannot read tracked blobs",
    };
  }
};

/**
 * Tests and test helpers of a package that open files directly.
 * Production modules are left out: their tests are found through imports.
 */
export const readFileReadingTests = (root: string, packageDir: string): readonly string[] => {
  const result = spawnSync(
    GIT_BIN,
    [
      "--no-replace-objects",
      "-C",
      root,
      "grep",
      "-lzE",
      FILE_ACCESS_PATTERN,
      "--",
      `${packageDir}/src`,
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0 && result.status !== GIT_GREP_NO_MATCH) {
    throw new Error(result.stderr.trim() || "git grep failed");
  }
  return result.stdout
    .split("\0")
    .filter((path) => path.length > 0)
    .filter((path) => TEST_CODE.test(path))
    .map((path) => path.slice(packageDir.length + 1));
};

// Every outgoing tip resolves to HEAD. Exclude only history the receiver has.
const needsHistory = (root: string, refs: readonly PushRef[]): boolean =>
  refs.length > 0 &&
  !refs.some(
    ({ localSha, remoteSha }) =>
      !/^0+$/u.test(localSha) &&
      /^[a-f0-9]{40}$/u.test(remoteSha) &&
      runGit(root, ["merge-base", "--is-ancestor", "origin/main", remoteSha]).ok,
  );

export const scanRange = (root: string, refs: readonly PushRef[], remote: string): string => {
  const newBranch = refs.some(
    ({ remoteRef, remoteSha }) => remoteRef.startsWith("refs/heads/") && /^0+$/u.test(remoteSha),
  );
  if (!newBranch) return needsHistory(root, refs) ? "HEAD" : "origin/main..HEAD";
  const names = runGit(root, ["remote"]);
  if (!names.ok || !names.stdout.split("\n").includes(remote) || !remote) return "HEAD";
  const main = runGit(root, ["show-ref", "--verify", "--quiet", `refs/remotes/${remote}/main`]);
  return main.ok ? `HEAD --not --remotes=${remote}` : "HEAD";
};
