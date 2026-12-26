import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import { createGitRepo, git, writeFile } from "./git-repo.fixture.ts";

const CLI = join(import.meta.dirname, "../check-push.ts");
const run = (cwd: string, env: NodeJS.ProcessEnv, args = ["--push-refs", ""]) =>
  spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
  });

// An empty push has nothing to check, so the redirects are tried with a commit on its way out.
const outgoing = (sha: string): string[] => [
  "--push-refs",
  `refs/heads/main ${sha} refs/heads/main ${"0".repeat(40)}`,
];

test("rejects a core.worktree redirect shared by both Git contexts", () => {
  const { root, base } = createGitRepo("push-local-", [["sub/file", "local"]]);
  const { root: other } = createGitRepo("push-other-", [["file", "other"]]);
  try {
    writeFile(other, "config", `[core]\nworktree = ${other}\n`);
    expect(run(join(root, "sub"), {}).status).toBe(0);
    // Git versions differ in which config scopes honor core.worktree.
    // Set the same value locally so the redirect always takes effect.
    git(root, ["config", "core.worktree", other]);
    for (const variable of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM", "GIT_CONFIG"]) {
      const result = run(root, { [variable]: join(other, "config") }, outgoing(base));
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^check:push: Git context differs[^\n]*\n$/u);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

test("a foreign Git directory produces one diagnostic without a stack", () => {
  const { root, base } = createGitRepo("push-local-", [["file", "local"]]);
  const { root: other } = createGitRepo("push-other-", [["file", "other"]]);
  try {
    const result = run(root, { GIT_DIR: join(other, ".git") }, outgoing(base));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^check:push: Git context differs[^\n]*\n$/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  }
});

function installProbe(bin: string): void {
  // Stop at the preflight after observing the child environment.
  writeFile(
    bin,
    "node",
    `#!/bin/sh
test -z "$GIT_DIR$GIT_INDEX_FILE$GIT_WORK_TREE" && test "$GIT_NO_REPLACE_OBJECTS" = 1 && echo isolated-child
exit 1
`,
  );
  chmodSync(join(bin, "node"), 0o755);
}

test("the first check sees original objects and no inherited Git paths", () => {
  const { root } = createGitRepo("push-step-", [["file", "local"]]);
  const bin = mkdtempSync(join(tmpdir(), "push-bin-"));
  try {
    installProbe(bin);
    const result = run(
      root,
      {
        PATH: bin,
        HOME: bin,
        GIT_DIR: join(root, ".git"),
        GIT_INDEX_FILE: join(root, ".git/index"),
        GIT_WORK_TREE: root,
      },
      ["--full"],
    );
    expect(result.stdout).toContain("isolated-child");
    expect(result.status).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  }
});
