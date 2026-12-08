// Process and archive helpers for the release script: child processes with
// checked exit codes, HEAD's commit time, deterministic staged timestamps and
// the neutral gzip container.

import { execFileSync, spawnSync } from "node:child_process";
import {
  lstatSync,
  lutimesSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { RELEASE_TAR_FLAGS } from "./release-archive-check.ts";

export const run = (
  file: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
) => spawnSync(file, args, { cwd, env, encoding: "utf8" });

export const must = (
  result: ReturnType<typeof run>,
  expected: number,
  what: string,
): string => {
  if (result.status !== expected) {
    throw new Error(
      `${what}: exit ${String(result.status)} (expected ${String(expected)})\n${result.stdout}${result.stderr}`,
    );
  }
  return `${result.stdout}${result.stderr}`;
};

/** Commit time of HEAD in whole seconds; a failing git call fails the build. */
export const commitTime = (repo: string): number => {
  const text = execFileSync(
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- git from the operator PATH; no shell, fixed arguments.
    "git",
    ["log", "-1", "--no-show-signature", "--format=%ct"],
    {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();
  const seconds = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(seconds) || String(seconds) !== text)
    throw new Error(`git log: unreadable commit time ${text}`);
  return seconds;
};

/** Tag pointing at HEAD; undefined when the commit is not tagged. */
export const tagAtHead = (repo: string): string | undefined => {
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- git from the operator PATH; no shell, fixed arguments.
    const tag = execFileSync("git", ["describe", "--tags", "--exact-match"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return tag === "" ? undefined : tag;
  } catch {
    // No tag on HEAD, no git, or not a repository: skip the tag comparison.
    return undefined;
  }
};

const MS_PER_SECOND = 1000;

/** Sets atime and mtime of `path` and every entry below it, symlinks included. */
export const stampTree = (path: string, seconds: number): void => {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path))
      stampTree(join(path, entry), seconds);
  }
  const time = new Date(seconds * MS_PER_SECOND);
  if (stat.isSymbolicLink()) lutimesSync(path, time, time);
  else utimesSync(path, time, time);
};

/** Writes an uncompressed tar of `name` from `outDir`, then gzips it neutrally. */
export const writeArchive = (
  outDir: string,
  name: string,
  archive: string,
): void => {
  const tarDir = mkdtempSync(join(tmpdir(), "code-scanner-tar-"));
  const tarFile = join(tarDir, `${name}.tar`);
  try {
    execFileSync(
      // eslint-disable-next-line sonarjs/no-os-command-from-path -- system tar from PATH, no shell, fixed arguments.
      "tar",
      ["-cf", tarFile, ...RELEASE_TAR_FLAGS, "-C", outDir, name],
      { env: { ...process.env, COPYFILE_DISABLE: "1" } },
    );
    writeFileSync(archive, gzipSync(readFileSync(tarFile)));
  } finally {
    rmSync(tarDir, { recursive: true, force: true });
  }
};
