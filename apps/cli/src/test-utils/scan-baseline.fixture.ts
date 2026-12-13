import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect } from "vitest";

import type { ScanArgs } from "../args.js";
import type { Io } from "../io.js";
import { runScanCommand } from "../scan-command.js";
import { detectorBuilds, historyPath } from "./scan-baseline-mocks.fixture.js";

export const REAL_SCAN_TIMEOUT_MS = 30_000;

// Synthetic keys only; the real CODESCAN_BASELINE_KEY never enters a test.
export const TEST_KEY = "abc".repeat(8);

export const OTHER_KEY = "xyz".repeat(8);

const roots: string[] = [];

export const cleanupFixtures = async () => {
  detectorBuilds.count = 0;
  for (const dir of roots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
};

const git = (cwd: string, args: readonly string[]): void => {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- test fixture setup: git resolves via PATH like in production
  execFileSync("git", ["-c", "init.defaultBranch=main", ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

export interface Fixture {
  readonly root: string;
  readonly repo: string;
  /** Writes (or rewrites) a tracked file. */
  readonly put: (rel: string, text: string) => Promise<void>;
}

export const makeRepo = async (
  files: Readonly<Record<string, string>>,
): Promise<Fixture> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-baseline-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  historyPath.value = join(root, ".home", ".code-scanner", "history.db");
  git(repo, ["init", "-q"]);
  const put = async (rel: string, text: string): Promise<void> => {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text, "utf8");
    git(repo, ["add", rel]);
  };
  for (const [rel, text] of Object.entries(files)) {
    await put(rel, text);
  }
  return { root, repo, put };
};

const ioOf = (
  env: NodeJS.ProcessEnv,
): Io & { stdout: string[]; stderr: string[] } => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env,
    isTty: false,
    stdout,
    stderr,
  };
};

let runCounter = 0;

export const scan = async (
  fixture: Fixture,
  extra: Partial<ScanArgs> & {
    noFail?: boolean;
    reveal?: boolean;
    maskEdge?: 0 | 1 | 2;
    /** The baseline secret of the environment; undefined leaves it unset. */
    key?: string | undefined;
  } = {},
): Promise<{
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly outDir: string;
}> => {
  runCounter += 1;
  const outDir = join(fixture.root, `out-${runCounter}`);
  const { noFail, reveal, maskEdge, key: keyArg, ...rest } = extra;
  const key = "key" in extra ? keyArg : TEST_KEY;
  const io = ioOf({
    PATH: process.env.PATH,
    ...(key === undefined ? {} : { CODESCAN_BASELINE_KEY: key }),
  });
  const code = await runScanCommand(
    {
      command: "scan",
      target: fixture.repo,
      flags: {
        out: outDir,
        noCache: true,
        streams: ["oss"],
        ...(noFail === true ? { noFail } : {}),
        ...(reveal === true ? { reveal } : {}),
        ...(maskEdge === undefined ? {} : { maskEdge }),
      },
      ...rest,
    },
    io,
  );
  const result = {
    code,
    out: io.stdout.join(""),
    err: io.stderr.join(""),
    outDir,
  };
  // Every run of this file checks the secret never reaches the terminal.
  const secret = key?.trim();
  if (secret !== undefined && secret !== "") {
    expect(result.out).not.toContain(secret);
    expect(result.err).not.toContain(secret);
  }
  return result;
};

export const TWO = {
  "a.txt": "secret:al_alpha_value_01\n",
  "b.txt": "secret:be_beta_value_02\n",
} as const;

export const findingsOf = async (
  outDir: string,
): Promise<
  readonly {
    kind: string;
    paths: readonly string[];
    excerpt: string;
  }[]
> =>
  (
    JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
      findings: { kind: string; paths: string[]; excerpt: string }[];
    }
  ).findings;
