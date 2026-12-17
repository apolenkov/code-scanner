import { spawnSync } from "node:child_process";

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

const GIT_BIN = "/usr/bin/git";
const GIT_GREP_NO_MATCH = 1;
const FILE_ACCESS_PATTERN = String.raw`from ['"](node:)?fs(/promises)?['"]|import\.meta\.glob`;
const TEST_CODE = /\.test\.[cm]?tsx?$|\.fixtures\.ts$|\/(?:tests|test-utils|test-support)\//u;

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
  const result = spawnSync(
    GIT_BIN,
    ["-C", root, "diff", "--no-renames", "--name-only", "-z", `${baseRef}...HEAD`],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    return { ok: false, files: [], error: result.stderr.trim() || "git diff failed" };
  }
  return { ok: true, files: result.stdout.split("\0").filter((path) => path.length > 0) };
};

export const resolveCommit = (root: string, revision: string): string | undefined => {
  const result = runGit(root, ["rev-parse", "--verify", "--quiet", `${revision}^{commit}`]);
  return result.ok ? result.stdout : undefined;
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
