import { rmSync } from "node:fs";

import { expect, test } from "vitest";

import { runPushChecks } from "../check-push.ts";
import { runGit } from "../git-context.ts";
import { createGitRepo, git } from "./git-repo.fixture.ts";

const scanOptions = async (root: string, head: string) => {
  const refs = `refs/heads/topic ${head} refs/heads/topic ${"0".repeat(40)}`;
  const args = ["--push-refs", refs];
  let options: readonly string[] | undefined;
  const code = await runPushChecks(root, args, {
    run: (steps) => {
      options = steps.find((step) => step.id === "secrets:commits")?.args;
      return Promise.resolve({ passed: steps.map((step) => step.id), failed: [], skipped: [] });
    },
  });
  expect(code).toBe(0);
  return options;
};

test.each([true, false])("new origin branch with origin/main available: %s", async (known) => {
  const { root, base } = createGitRepo("push-history-", [["README.md", "base"]]);
  try {
    git(root, ["remote", "add", "origin", "./origin"]);
    git(root, ["checkout", "-q", "-b", "topic"]);
    git(root, ["commit", "-q", "--allow-empty", "-m", "chore: topic"]);
    const head = runGit(root, ["rev-parse", "HEAD"]).stdout;
    if (!known) git(root, ["update-ref", "-d", "refs/remotes/origin/main"]);
    const range = known ? "origin/main..HEAD" : "HEAD";
    expect(await scanOptions(root, head)).toContain(`--log-opts=${range}`);
    expect(runGit(root, ["rev-list", range]).stdout).toBe(known ? head : `${head}\n${base}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
