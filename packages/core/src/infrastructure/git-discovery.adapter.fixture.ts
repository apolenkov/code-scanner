import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { afterAll } from "vitest";

/* ── Synthetic-repo fixtures for gitHeadSha / worktreeStatus ──
 *
 * These exercise the real `nodeExecFile` path: `git init` in a temp dir,
 * then mutate the index/worktree. Fixture git runs under a pinned env
 * (identity + nulled user configs) so the developer's gitconfig cannot
 * change what `git commit` does. */

/** Same env allowlist the adapter enforces on children, plus pinned
 * identity and nulled user configs. */
const FIXTURE_ENV_KEYS = ["PATH", "HOME", "TMPDIR"] as const;

export const FIXTURE_GIT_ENV: NodeJS.ProcessEnv = {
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

export const execFileAsync = promisify(execFile);
export const GIT_BIN = "git";

/** Real-git fixture timeout: `git init/add/commit` inside tmpdir slows
 * down dramatically under host load — several tests crossed the 5s
 * default in CI soak runs. The suite-level option covers every test that
 * spawns a real repository; mocked-exec describes keep the default. */
export const REAL_GIT_TIMEOUT_MS = 30_000;

export const fixtureGit = async (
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

export const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-git-discovery-"));
  createdDirs.push(dir);
  return dir;
};

/** init + commit the given files; returns the repo root. */
export const makeRepo = async (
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

export const writeRepoFile = (
  dir: string,
  path: string,
  text: string,
): void => {
  writeFileSync(join(dir, path), text, "utf8");
};
export const registerCleanup = (): void => {
  afterAll(() => {
    for (const dir of createdDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
};
