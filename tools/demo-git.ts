import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { devNull } from "node:os";
import { join } from "node:path";

import {
  applyDemoFixes,
  DEMO_FIXTURE_DIR,
  listFixturePaths,
  materializeDemoFixture,
} from "./demo-fixture.js";

const DEMO_AUTHOR = "Code Scanner Demo";
const DEMO_EMAIL = "code-scanner-demo@example.invalid";

const gitEnv = (): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  LANG: process.env.LANG,
  LC_ALL: process.env.LC_ALL,
  GIT_AUTHOR_NAME: DEMO_AUTHOR,
  GIT_AUTHOR_EMAIL: DEMO_EMAIL,
  GIT_COMMITTER_NAME: DEMO_AUTHOR,
  GIT_COMMITTER_EMAIL: DEMO_EMAIL,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
});

const git = (repoDir: string, args: readonly string[]): Promise<string> =>
  new Promise((resolveGit, rejectGit) => {
    // The checked operator-installed Git is also the binary used by scans.
    execFile(
      // eslint-disable-next-line sonarjs/no-os-command-from-path -- preflight requires Git on the operator PATH; run it without a shell in the private fixture.
      "git",
      [...args],
      { cwd: repoDir, env: gitEnv(), encoding: "utf8", shell: false },
      (error, stdout, stderr) =>
        error === null
          ? resolveGit(stdout.trim())
          : // The raw execFile error drops what the command printed: keep the
            // captured streams so a fixture failure is diagnosable.
            rejectGit(
              new Error(
                `git ${args.join(" ")} failed: ${error.message}\n${stderr.trim()}`,
              ),
            ),
    );
  });

export const listDemoFixturePaths = (): Promise<readonly string[]> =>
  listFixturePaths(DEMO_FIXTURE_DIR);

const assertCommitPaths = async (
  repoDir: string,
  expectedPaths: readonly string[],
): Promise<void> => {
  const actual = await git(repoDir, [
    "-c",
    "core.quotepath=false",
    "ls-tree",
    "-r",
    "--name-only",
    "HEAD",
  ]);
  const actualPaths = new Set(actual.split("\n").filter(Boolean));
  const matches =
    actualPaths.size === expectedPaths.length &&
    expectedPaths.every((path) => actualPaths.has(path));
  if (!matches) {
    throw new Error(
      `demo git commit does not contain the fixed ${expectedPaths.length}-path fixture`,
    );
  }
};

const commitState = async (
  repoDir: string,
  message: string,
  expectedPaths: readonly string[],
): Promise<string> => {
  await git(repoDir, ["add", "--all"]);
  await git(repoDir, ["commit", "--quiet", "-m", message]);
  const sha = await git(repoDir, ["rev-parse", "HEAD"]);
  await assertCommitPaths(repoDir, expectedPaths);
  return sha;
};

export const createBeforeDemoCommit = async (
  repoDir: string,
  expectedPaths: readonly string[],
): Promise<string> => {
  await materializeDemoFixture(repoDir);
  await git(repoDir, ["init", "--quiet", "--initial-branch=main"]);
  return commitState(repoDir, "Demo before fixes", expectedPaths);
};

export const createAfterDemoCommit = async (
  repoDir: string,
  expectedPaths: readonly string[],
): Promise<string> => {
  await applyDemoFixes(repoDir);
  return commitState(repoDir, "Demo after fixes", expectedPaths);
};

export const hashDemoPaths = async (
  repoDir: string,
  paths: readonly string[],
): Promise<Readonly<Record<string, string>>> => {
  const entries = await Promise.all(
    paths.map(async (path) => {
      const hash = createHash("sha256")
        .update(await readFile(join(repoDir, path)))
        .digest("hex");
      return [path, hash] as const;
    }),
  );
  return Object.fromEntries(entries);
};
