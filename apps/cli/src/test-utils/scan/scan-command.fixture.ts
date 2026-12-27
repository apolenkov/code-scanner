import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { vi } from "vitest";

import type { ScanArgs } from "../../args/args.js";
import { TEST_PI_PROVIDER } from "../../pi/provider.fixture.js";
import type { Io } from "../../process/io.js";
import { createMutableArray, type MutableArray } from "../../state/mutable-collections.js";
import { forEachSequential } from "./async-fixture.js";
import { setField } from "./mutable-fixture.js";
import {
  detectorControls,
  detectorFindings,
  historyControls,
  historyPath,
  preflightGate,
  reportPathRace,
} from "./scan-command-mocks.fixture.js";

/** Real scans: seconds on a loaded CI container, not the default 5 s. */
export const REAL_SCAN_TIMEOUT_MS = 30_000;

export const REPO_FILES: Readonly<Record<string, string>> = {
  "src/a.ts": "export const a = 1;\n",
  // A stale report left tracked inside the repo — the regression case.
  "report/old.html": "<!doctype html><html>stale report</html>\n",
  // Same "report" prefix, different directory — must NOT be excluded.
  "report2/keep.txt": "sibling of the report dir\n",
};

export const roots = createMutableArray<string>();

export const cleanupFixtures = async (): Promise<void> => {
  setField(preflightGate, "bypass", false);
  setField(historyControls, "failAt", undefined);
  setField(historyControls, "failCloseScope", undefined);
  historyControls.events.splice(0);
  historyControls.closedScopes.splice(0);
  historyControls.writesAfterClose.splice(0);
  detectorControls.calls.splice(0);
  setField(detectorFindings, "value", undefined);
  setField(detectorControls, "stopAtPath", undefined);
  setField(detectorControls, "errorAtPath", undefined);
  setField(detectorControls, "signals", ["SIGINT"]);
  detectorControls.emergencyCleanups.splice(0);
  vi.restoreAllMocks();
  setField(reportPathRace, "ancestor", undefined);
  setField(reportPathRace, "target", undefined);
  await forEachSequential(roots.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
};

export const git = (cwd: string, args: readonly string[]): void => {
  execFileSync("/usr/bin/git", ["-c", "init.defaultBranch=main", ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

/** Temp repo with the three tracked files + an offline config. */
export const makeRepo = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  await forEachSequential(Object.entries(REPO_FILES), async ([rel, content]) => {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  });
  // Untracked config: `streams: []` — no detector/env/network preflight.
  await writeFile(join(repo, "code-scanner.config.json"), JSON.stringify({ streams: [] }), "utf8");
  git(repo, ["init", "-q"]);
  git(repo, ["add", ...Object.keys(REPO_FILES)]);
  return { root, repo };
};

export const ioOf = (
  env: Readonly<Record<string, string | undefined>> = {},
): Io & { stdout: MutableArray<string>; stderr: MutableArray<string> } => {
  const stdout = createMutableArray<string>();
  const stderr = createMutableArray<string>();
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env: { PATH: process.env.PATH, ...env },
    isTty: false,
    stdout,
    stderr,
  };
};

export const scanArgs = (repo: string, out: string): ScanArgs => ({
  command: "scan",
  target: repo,
  // `streams: []` is a flag — repo-local config is untrusted and can no
  // longer pin stream selection.
  flags: { out, noCache: true, streams: [] },
});

/** The trusted `pi` section: provider, key variable and model (synthetic). */
export const PI_SECTION = { ...TEST_PI_PROVIDER };

export const setHistoryPath = (repo: string): void => {
  setField(historyPath, "value", join(dirname(repo), ".home", ".code-scanner", "history.db"));
};
