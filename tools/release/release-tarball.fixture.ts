// Shared helpers for release tarball tests.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { expect, type Mock, onTestFinished, vi } from "vitest";

import { RELEASE_TAR_FLAGS } from "./release-archive-check.js";
import { releaseName } from "./release-tarball.js";

const PACKAGE_JSON = "package.json";

export const VERSION = "1.2.3";
export const NAME = releaseName(VERSION);
export const COMMIT_TIME = 1_700_000_000;
const OLD_TIME = 1_600_000_000;
const MS_PER_SECOND = 1000;
const EXECUTABLE_MODE = 0o755;

/** Sets atime and mtime on a tree, as the release script does before packing. */
const stamp = (path: string, seconds: number): void => {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    readdirSync(path).forEach((entry) => {
      stamp(join(path, entry), seconds);
    });
  }
  const time = new Date(seconds * MS_PER_SECOND);
  if (stat.isSymbolicLink()) lutimesSync(path, time, time);
  else utimesSync(path, time, time);
};

/** Synthetic stand-in for the built CLI: reports `version`, finds one secret. */
export const fakeCli = (version: string, scanExit = 1, scanOut = "1 finding"): string =>
  `#!/bin/sh
case "$1" in
  --version) echo ${version} ;;
  scan) echo "${scanOut}"; exit ${String(scanExit)} ;;
esac
`;

const sh = (file: string, args: string[]): void => {
  const r = spawnSync(file, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${file} ${args.join(" ")}: ${r.stderr}`);
};

export const setupReleaseSpies = (): void => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
};

export const cleanupReleaseSpies = (): void => {
  vi.restoreAllMocks();
};

export const createTmp = (): string => {
  const tmp = mkdtempSync(join(tmpdir(), "release-test-"));
  onTestFinished(() => {
    rmSync(tmp, { recursive: true, force: true });
  });
  return tmp;
};

export const errors = (): string =>
  vi
    .mocked(console.error)
    .mock.calls.map((c) => String(c[0]))
    .join("\n");

/** Packs a release directory the way main() does. */
export const pack = (tmp: string, files: Record<string, string>): string => {
  const src = join(tmp, "src");
  rmSync(src, { recursive: true, force: true });
  Object.entries(files).forEach(([rel, text]) => {
    const path = join(src, NAME, rel);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
    if (rel.startsWith("bin/")) chmodSync(path, EXECUTABLE_MODE);
  });
  stamp(join(src, NAME), COMMIT_TIME);
  const tarFile = join(tmp, `${NAME}.tar`);
  sh("tar", ["-cf", tarFile, ...RELEASE_TAR_FLAGS, "-C", src, NAME]);
  const archive = join(tmp, `${NAME}.tgz`);
  writeFileSync(archive, gzipSync(readFileSync(tarFile)));
  return archive;
};

export const good = {
  "bin/code-scanner": fakeCli(VERSION),
  VERSION: `${VERSION}\n`,
};

export const captureError = (action: () => void): string => {
  try {
    action();
    return "";
  } catch (error) {
    return String(error);
  }
};

/** A minimal repository: two package.json files and no release output yet. */
export const makeRepo = (tmp: string, cliVersion = VERSION, rootVersion = VERSION): string => {
  const repo = join(tmp, "repo");
  mkdirSync(join(repo, "apps/cli"), { recursive: true });
  writeFileSync(join(repo, "LICENSE"), "MIT License\n");
  writeFileSync(join(repo, PACKAGE_JSON), JSON.stringify({ version: rootVersion }));
  writeFileSync(join(repo, "apps/cli/package.json"), JSON.stringify({ version: cliVersion }));
  return repo;
};

const writeStubbedPnpm = (root: string): void => {
  mkdirSync(join(root, "dist/apps/cli/src"), { recursive: true });
  mkdirSync(join(root, "node_modules/.pnpm"), { recursive: true });
  writeFileSync(
    join(root, "dist/apps/cli/src/cli.js"),
    `const [cmd] = process.argv.slice(2);
if (cmd === "--version") console.log("${VERSION}");
else { console.log("1 finding"); process.exitCode = 1; }
`,
  );
  writeFileSync(
    join(root, PACKAGE_JSON),
    JSON.stringify({ name: "cli", dependencies: { a: "file:/x" } }),
  );
  [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "node_modules/.modules.yaml",
    "node_modules/.pnpm/lock.yaml",
  ].forEach((junk) => {
    writeFileSync(join(root, junk), "junk\n");
  });
  symlinkSync(PACKAGE_JSON, join(root, "linked.json"));
  stamp(root, OLD_TIME);
};

interface StubToolsInput {
  readonly printedVersion?: string;
  readonly tag?: string | null;
  readonly commitSeconds?: number;
  readonly commitError?: Error;
}

interface NormalizedStub {
  readonly printedVersion: string;
  readonly tag: string | null;
  readonly commitSeconds: number;
  readonly commitError: Error | undefined;
}

const normalizeStub = (input: StubToolsInput): NormalizedStub => ({
  printedVersion: input.printedVersion ?? VERSION,
  tag: input.tag === undefined ? `v${VERSION}` : input.tag,
  commitSeconds: input.commitSeconds ?? COMMIT_TIME,
  commitError: input.commitError,
});

const gitStub = (args: readonly string[], stub: NormalizedStub): string => {
  if (args[0] !== "log") {
    if (stub.tag === null) throw new Error("no tag on HEAD");
    return `${stub.tag}\n`;
  }
  if (stub.commitError !== undefined) throw stub.commitError;
  return `${String(stub.commitSeconds)}\n`;
};

/**
 * Stub of `git log -1 --format=%ct`, `git describe --tags --exact-match
 * HEAD`, `pnpm deploy --prod <root>` and the wrapper's --version;
 * `tag: null` means no tag on HEAD.
 */
export const stubTools = (exec: Mock, input: StubToolsInput = {}): void => {
  const stub = normalizeStub(input);
  exec.mockImplementation((file: string, args: string[], options?: object): string => {
    if (file === "git") return gitStub(args, stub);
    if (file === "pnpm") {
      writeStubbedPnpm(String(args.at(-1)));
      return "";
    }
    if (file === "tar") {
      const r = spawnSync(file, args, options);
      if (r.status !== 0) throw new Error("tar failed");
      return "";
    }
    return `${stub.printedVersion}\n`;
  });
};

export const expectPnpmDeploy = (exec: Mock, repo: string, staged: string): void => {
  expect(exec.mock.calls.find(([file]) => file === "pnpm")).toEqual([
    "pnpm",
    [
      "--filter",
      "@codescan/cli",
      "deploy",
      "--prod",
      "--config.package-import-method=clone-or-copy",
      staged,
    ],
    { cwd: repo, stdio: "inherit" },
  ]);
};
