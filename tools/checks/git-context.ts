import { spawnSync } from "node:child_process";

import { compareTrackedContents } from "./worktree/worktree-content.ts";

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

export const runGit = (root: string, args: readonly string[]): GitResult => {
  const result = spawnSync(GIT_BIN, ["-C", root, ...args], { encoding: "utf8" });
  return {
    ok: result.status === 0,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
  };
};

export const findRoot = (): string => {
  const result = spawnSync(GIT_BIN, ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr.trim());
  return result.stdout.trim();
};

export const readChangedFiles = (root: string, baseRef: string): ChangedFilesResult => {
  const result = spawnSync(GIT_BIN, ["-C", root, "diff", ...DIFF_PATH_ARGS, `${baseRef}...HEAD`], {
    encoding: "utf8",
  });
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
  const result = spawnSync(GIT_BIN, ["-C", root, ...args], { encoding: "utf8" });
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

const verifyTrackedContents = (root: string, commit: string): ChangedFilesResult => {
  const listed = readGitPaths(root, ["ls-tree", "-r", "-z", commit]);
  if (!listed.ok) return listed;
  try {
    return { ok: true, files: compareTrackedContents(root, listed.files) };
  } catch (error) {
    return {
      ok: false,
      files: [],
      error: error instanceof Error ? error.message : "cannot read tracked blobs",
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
  const staged = readGitPaths(root, ["diff", ...DIFF_PATH_ARGS, "--cached", commit]);
  if (!staged.ok) return { ok: false, error: staged.error ?? "git diff --cached failed" };
  const unstaged = readGitPaths(root, ["diff", ...DIFF_PATH_ARGS]);
  if (!unstaged.ok) return { ok: false, error: unstaged.error ?? "git diff failed" };
  const untracked = readUntracked(root);
  if (!untracked.ok) return { ok: false, error: untracked.error ?? "git ls-files failed" };
  const sources = untracked.files;
  // Already-dirty trees are refused without reading tracked content a second time.
  if ([staged.files, unstaged.files, sources].some((files) => files.length > 0)) {
    return { ok: true, staged: staged.files, unstaged: unstaged.files, untracked: sources };
  }
  const actual = verifyTrackedContents(root, commit);
  if (!actual.ok) return { ok: false, error: actual.error ?? "cannot compare tracked contents" };
  return { ok: true, staged: [], unstaged: actual.files, untracked: [] };
};

export const readWorktreeStatus = (root: string, commit = "HEAD"): WorktreeStatusResult => {
  return indexFlagProblem(root) ?? compareWorktree(root, commit);
};

/**
 * Tests and test helpers of a package that open files directly.
 * Production modules are left out: their tests are found through imports.
 */
export const readFileReadingTests = (root: string, packageDir: string): readonly string[] => {
  const result = spawnSync(
    GIT_BIN,
    ["-C", root, "grep", "-lzE", FILE_ACCESS_PATTERN, "--", `${packageDir}/src`],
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
