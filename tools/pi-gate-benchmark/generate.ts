/// <reference types="node" />

// Deterministic writer of the code-like Pi-gate benchmark corpus.
// Same seed → same bytes. Labels (`labels.jsonl`) are written NEXT TO the
// scanned git tree, never inside it.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";

import type { SensitiveCategory } from "./bank.js";
import type { PlanBucket } from "./corpus-plan.js";
import { planCorpus } from "./corpus-plan.js";
import type { CorpusLanguage } from "./render.js";

export const GENERATOR_VERSION = "pi-gate-corpus-v1";
const DEFAULT_SEED = 2301;
const DEFAULT_FILE_COUNT = 180;

export interface LabelRow {
  readonly path: string;
  readonly bucket: PlanBucket;
  readonly category: SensitiveCategory | null;
  readonly language: CorpusLanguage;
  readonly sha256: string;
}

const sha256Hex = (content: string): string =>
  createHash("sha256").update(content, "utf8").digest("hex");

const gitEnv = (): NodeJS.ProcessEnv => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  LANG: process.env.LANG,
  LC_ALL: process.env.LC_ALL,
  GIT_AUTHOR_NAME: "code-scanner-benchmark",
  GIT_AUTHOR_EMAIL: "benchmark@example.invalid",
  GIT_COMMITTER_NAME: "code-scanner-benchmark",
  GIT_COMMITTER_EMAIL: "benchmark@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
});

const git = (repoDir: string, args: readonly string[]): Promise<string> =>
  new Promise((resolveGit, rejectGit) => {
    execFile(
      // eslint-disable-next-line sonarjs/no-os-command-from-path -- operator-installed Git, fixed argv, no shell
      "git",
      [...args],
      { cwd: repoDir, env: gitEnv(), encoding: "utf8", shell: false },
      (error, stdout, stderr) =>
        error === null
          ? resolveGit(stdout.trim())
          : rejectGit(
              new Error(`git ${args.join(" ")} failed: ${stderr.trim()}`),
            ),
    );
  });

export interface GeneratedCorpus {
  readonly repoDir: string;
  readonly labelsPath: string;
  readonly commitSha: string;
  readonly seed: number;
  readonly labels: readonly LabelRow[];
}

const byPath = (left: LabelRow, right: LabelRow): number =>
  left.path.localeCompare(right.path);

const claimRepoDir = async (outDir: string): Promise<string> => {
  const repoDir = join(outDir, "repo");
  await mkdir(outDir, { recursive: true });
  try {
    await mkdir(repoDir);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new Error("generate: corpus repository is occupied", {
        cause: error,
      });
    }
    throw error;
  }
  return repoDir;
};

/**
 * Write the corpus: files into `<outDir>/repo` (committed git tree, ready
 * to scan), labels into `<outDir>/labels.jsonl` (outside the tree).
 */
export const generateCorpus = async (options: {
  readonly outDir: string;
  readonly seed?: number;
  readonly count?: number;
}): Promise<GeneratedCorpus> => {
  const seed = options.seed ?? DEFAULT_SEED;
  const files = planCorpus(options.count ?? DEFAULT_FILE_COUNT, seed);
  const repoDir = await claimRepoDir(options.outDir);
  const labels: LabelRow[] = [];
  for (const file of files) {
    const absolute = join(repoDir, file.relativePath);
    await mkdir(join(absolute, ".."), { recursive: true });
    await writeFile(absolute, file.content, "utf8");
    labels.push({
      path: file.relativePath,
      bucket: file.bucket,
      category: file.category,
      language: file.language,
      sha256: sha256Hex(file.content),
    });
  }
  const ordered = [...labels].sort(byPath);
  const labelsPath = join(options.outDir, "labels.jsonl");
  await writeFile(
    labelsPath,
    `${ordered.map((row) => JSON.stringify(row)).join("\n")}\n`,
    "utf8",
  );
  await commitRepo(repoDir, seed);
  const commitSha = await git(repoDir, ["rev-parse", "HEAD"]);
  return { repoDir, labelsPath, commitSha, seed, labels: ordered };
};

const commitRepo = async (repoDir: string, seed: number): Promise<void> => {
  await git(repoDir, ["init", "--quiet", "--initial-branch=main"]);
  await git(repoDir, ["add", "--all"]);
  await git(repoDir, [
    "commit",
    "--quiet",
    "-m",
    `Benchmark corpus ${GENERATOR_VERSION} seed=${seed}`,
  ]);
};

/** Sorted POSIX-relative paths of every corpus file under `dir`. */
export const listTreeFiles = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath.slice(dir.length + 1), entry.name))
    .filter((relative) => relative !== ".git" && !relative.startsWith(".git/"))
    .sort(byTreePath);
};

const byTreePath = (left: string, right: string): number =>
  left.localeCompare(right);

interface GenerateArgs {
  readonly outDir: string;
  readonly seed: number;
  readonly count: number;
}

export const parseArgs = (argv: readonly string[]): GenerateArgs => {
  let outDir: string | undefined;
  let seed = DEFAULT_SEED;
  let count = DEFAULT_FILE_COUNT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out") outDir = argv[i + 1];
    else if (arg === "--seed") seed = Number(argv[i + 1]);
    else if (arg === "--count") count = Number(argv[i + 1]);
  }
  if (outDir === undefined) {
    throw new Error("generate: --out <dir> is required");
  }
  if (
    !Number.isSafeInteger(seed) ||
    !Number.isSafeInteger(count) ||
    count < 1
  ) {
    throw new Error("generate: --seed/--count must be positive integers");
  }
  return { outDir, seed, count };
};

const printManifest = (result: GeneratedCorpus): void => {
  process.stdout.write(
    `${JSON.stringify({
      generator: GENERATOR_VERSION,
      repoDir: result.repoDir,
      labelsPath: result.labelsPath,
      commitSha: result.commitSha,
      seed: result.seed,
      files: result.labels.length,
    })}\n`,
  );
};

const isMain = ((): boolean => {
  const entry = process.argv[1];
  return typeof entry === "string" && entry.endsWith("generate.ts");
})();

export const main = async (argv: readonly string[]): Promise<void> => {
  const args = parseArgs(argv);
  const outDir =
    args.outDir === "{tmp}"
      ? await mkdtemp(join(tmpdir(), "pi-gate-corpus-"))
      : args.outDir;
  await generateCorpus({ outDir, seed: args.seed, count: args.count })
    .then(printManifest)
    .catch((error: unknown) => {
      process.stderr.write(`generate failed: ${String(error)}\n`);
      process.exitCode = 1;
    });
};

if (isMain) await main(process.argv.slice(2));
