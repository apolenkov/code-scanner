// Throwaway git repository around a written recall corpus: the scanner only
// reads git-tracked files, so both the offline gate and the live run commit
// the corpus before scanning it.

import { execFile } from "node:child_process";
import { devNull } from "node:os";
import { promisify } from "node:util";

import { safeChildEnv } from "@codescan/core";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 60_000;

/** Pinned config on every call: a developer's global git config must not
 * change stored bytes (autocrlf) or spawn signing hooks (gpgsign). */
const git = async (cwd: string, args: readonly string[]): Promise<void> => {
  await execFileAsync(
    "git",
    [
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.autocrlf=false",
      "-c",
      "init.defaultBranch=main",
      ...args,
    ],
    {
      cwd,
      env: {
        ...safeChildEnv(),
        GIT_AUTHOR_NAME: "Code Scanner Recall",
        GIT_AUTHOR_EMAIL: "codescan-recall@example.invalid",
        GIT_COMMITTER_NAME: "Code Scanner Recall",
        GIT_COMMITTER_EMAIL: "codescan-recall@example.invalid",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_SYSTEM: devNull,
      },
      timeout: GIT_TIMEOUT_MS,
    },
  );
};

export const commitRecallCorpus = async (repoDir: string): Promise<void> => {
  await git(repoDir, ["init", "--quiet"]);
  await git(repoDir, ["add", "-A"]);
  await git(repoDir, ["commit", "-m", "recall corpus", "--quiet"]);
};
