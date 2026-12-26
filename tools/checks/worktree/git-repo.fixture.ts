// Real Git fixture setup shared by the selection and worktree tests.
// Each caller supplies its own file universe and temporary directory prefix.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { runGit } from "../git-context.ts";

// A Vitest worker must never point its temporary repositories at the caller's index.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) Reflect.deleteProperty(process.env, name);
}

const GIT_BIN = "/usr/bin/git";

export const git = (root: string, args: readonly string[]): void => {
  const result = spawnSync(GIT_BIN, ["-C", root, ...args], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
};

export const writeFile = (root: string, path: string, content: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

export const createGitRepo = (
  prefix: string,
  files: readonly (readonly [string, string])[],
): { readonly root: string; readonly base: string } => {
  const root = mkdtempSync(join(tmpdir(), prefix));
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  git(root, ["config", "user.name", "fixture"]);
  for (const [path, content] of files) writeFile(root, path, content);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "chore: base"]);
  const base = runGit(root, ["rev-parse", "HEAD"]).stdout;
  git(root, ["update-ref", "refs/remotes/origin/main", base]);
  return { root, base };
};
