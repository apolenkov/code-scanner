import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect } from "vitest";

import type { ScanArgs } from "../../args/args.js";
import type { Io } from "../../exit-code/io.js";
import { runScanCommand } from "../../scan-command/scan-command.js";
import { createStateCell, updateCell } from "../../scan-command/state-cell.js";
import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { forEachSequential } from "./async-fixture.js";
import { setField } from "./mutable-fixture.js";
import { detectorBuilds, historyPath } from "./scan-baseline-mocks.fixture.js";

export const REAL_SCAN_TIMEOUT_MS = 30_000;

// Synthetic keys only; the real CODESCAN_BASELINE_KEY never enters a test.
export const TEST_KEY = "abc".repeat(8);

export const OTHER_KEY = "xyz".repeat(8);

const roots = createMutableArray<string>();

export const cleanupFixtures = async (): Promise<void> => {
  setField(detectorBuilds, "count", 0);
  await forEachSequential(roots.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
};

const git = (cwd: string, args: readonly string[]): void => {
  execFileSync("/usr/bin/git", ["-c", "init.defaultBranch=main", ...args], {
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

export const makeRepo = async (files: Readonly<Record<string, string>>): Promise<Fixture> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-baseline-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  setField(historyPath, "value", join(root, ".home", ".code-scanner", "history.db"));
  git(repo, ["init", "-q"]);
  const put = async (rel: string, text: string): Promise<void> => {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text, "utf8");
    git(repo, ["add", rel]);
  };
  await forEachSequential(Object.entries(files), async ([rel, text]) => {
    await put(rel, text);
  });
  return { root, repo, put };
};

const ioOf = (
  env: NodeJS.ProcessEnv,
): Io & { stdout: MutableArray<string>; stderr: MutableArray<string> } => {
  const stdout = createMutableArray<string>();
  const stderr = createMutableArray<string>();
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env,
    isTty: false,
    stdout,
    stderr,
  };
};

const runCounter = createStateCell(0);

type ScanExtra = Partial<ScanArgs> & {
  noFail?: boolean;
  reveal?: boolean;
  maskEdge?: 0 | 1 | 2;
  /** The baseline secret of the environment; undefined leaves it unset. */
  key?: string | undefined;
};

const scanEnvOf = (key: string | undefined): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH,
  ...(key === undefined ? {} : { CODESCAN_BASELINE_KEY: key }),
});

interface ScanFlagOptions {
  readonly noFail?: boolean | undefined;
  readonly reveal?: boolean | undefined;
  readonly maskEdge?: 0 | 1 | 2 | undefined;
}

const scanFlagsOf = (
  outDir: string,
  { noFail, reveal, maskEdge }: ScanFlagOptions,
): NonNullable<ScanArgs["flags"]> => ({
  out: outDir,
  noCache: true,
  streams: ["oss"],
  ...(noFail === true ? { noFail } : {}),
  ...(reveal === true ? { reveal } : {}),
  ...(maskEdge === undefined ? {} : { maskEdge }),
});

const assertSecretHidden = (
  key: string,
  result: { readonly out: string; readonly err: string },
): void => {
  const secret = key.trim();
  if (secret === "") return;
  expect(result.out).not.toContain(secret);
  expect(result.err).not.toContain(secret);
};

export const scan = async (
  fixture: Fixture,
  extra: ScanExtra = {},
): Promise<{
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly outDir: string;
}> => {
  updateCell(runCounter, (currentValue) => currentValue + 1);
  const outDir = join(fixture.root, `out-${String(runCounter.get())}`);
  const { noFail, reveal, maskEdge, key: keyArg, ...rest } = extra;
  const key = "key" in extra ? keyArg : TEST_KEY;
  const io = ioOf(scanEnvOf(key));
  const code = await runScanCommand(
    {
      command: "scan",
      target: fixture.repo,
      flags: scanFlagsOf(outDir, { noFail, reveal, maskEdge }),
      ...rest,
    },
    io,
  );
  return splitStep0001({ code, io, outDir, key });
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

interface SplitStep0001Context {
  readonly code: number;
  readonly io: Io & { stdout: MutableArray<string>; stderr: MutableArray<string> };
  readonly outDir: string;
  readonly key: string | undefined;
}
function splitStep0001(splitContext: SplitStep0001Context): {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly outDir: string;
} {
  const { code, io, outDir, key } = splitContext;
  const result = {
    code,
    out: io.stdout.join(""),
    err: io.stderr.join(""),
    outDir,
  };
  if (key !== undefined) assertSecretHidden(key, result);
  return result;
}
