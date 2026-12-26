import { rmSync } from "node:fs";

import { expect, test } from "vitest";

import { runPushChecks } from "../check-push.ts";
import { runGit } from "../git-context.ts";
import { createGitRepo, git } from "./git-repo.fixture.ts";

const scanOptions = async (root: string, remote: string, head: string) => {
  const refs = `refs/heads/topic ${head} refs/heads/topic ${"0".repeat(40)}`;
  const args = ["--push-refs", refs, "--remote", remote];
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

test.each([
  ["origin", "HEAD --not --remotes=origin"],
  ["receiver", "HEAD"],
  ["./origin", "HEAD"],
  ["mirror", "HEAD --not --remotes=mirror"],
])("selects new branch history for %s", async (remote, range) => {
  const { root, base } = createGitRepo("push-remote-", [["README.md", "base"]]);
  try {
    git(root, ["checkout", "-q", "-b", "topic"]);
    git(root, ["commit", "-q", "--allow-empty", "-m", "chore: topic"]);
    const head = runGit(root, ["rev-parse", "HEAD"]).stdout;
    for (const name of ["origin", "mirror", "receiver"]) {
      git(root, ["remote", "add", name, `./${name}`]);
    }
    git(root, ["update-ref", "refs/remotes/origin/topic", head]);
    git(root, ["update-ref", "refs/remotes/mirror/main", base]);
    expect(await scanOptions(root, remote, head)).toContain(`--log-opts=${range}`);
    const commits = runGit(root, ["rev-list", ...range.split(" ")]);
    expect(commits.ok).toBe(true);
    if (remote === "origin") expect(commits.stdout).toBe("");
    else if (remote === "mirror") expect(commits.stdout).toBe(head);
    else expect(commits.stdout).toBe(`${head}\n${base}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
