// Temp-directory teardown for e2e tests. A plain `rm -rf` of a repo dir
// can lose to filesystem-object teardown on macOS after real git/gitleaks
// runs — the final cleanup of a scale corpus failed with ENOTEMPTY on
// `.git/info`. Node retries ENOTEMPTY/EBUSY/EPERM natively; force+recursive
// alone does not wait.
//
// This module doubles as the leftover-tempdir witness and its runner. The
// package's test, scale-smoke and recall:live scripts run
// `node src/temp-dir.ts --run vitest run …`: the runner creates a private
// mkdtemp directory (cs-e2e-run-*) in os.tmpdir(), hands it to the command as
// TMPDIR and, once the command has ended, checks ONLY that directory for
// e2e-owned leftovers: directly in it and in the tmp of a direct Vitest
// sandbox (codescan-test-root-*). Everything else in the shared tmpdir — a
// live Vitest run of another tab or package, debris of earlier runs — is
// neither read, counted nor removed, so it cannot fail this run. A clean run
// removes its directory; leftovers keep it, are named, and exit 1.
// `node src/temp-dir.ts <run directory>` runs the check alone. The prefix
// list is deliberately narrow: suites in other packages (e.g.
// code-scanner-git-discovery-*) must not be flagged here.

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RM_MAX_RETRIES = 5;
const RM_RETRY_DELAY_MS = 200;

/** rm -rf with bounded retries — the shared teardown for every temp
 * directory an e2e test materializes. */
export const removeTempDir = (dir: string): Promise<void> =>
  rm(dir, {
    recursive: true,
    force: true,
    maxRetries: RM_MAX_RETRIES,
    retryDelay: RM_RETRY_DELAY_MS,
  });

/** Tmpdir prefixes this package's suites create — the witness checks only
 * what e2e can leave behind. */
const E2E_TEMP_PREFIXES = [
  "codescan-e2e-",
  "code-scanner-scale-",
  "code-scanner-gitleaks-",
  "codescan-pi-profile-",
] as const;

/** Per-run directory prefix. It is neither an e2e prefix nor
 * `codescan-test-root-`, and the sandbox lives one level below it, so a
 * checkout running the older witness over the shared tmpdir never mistakes a
 * live run directory for a leftover. */
const RUN_DIR_PREFIX = "cs-e2e-run-";

const e2eDirectories = async (root: string): Promise<string[]> =>
  (await readdir(root, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isDirectory() && E2E_TEMP_PREFIXES.some((prefix) => entry.name.startsWith(prefix)),
    )
    .map((entry) => join(root, entry.name));

const isMissingPathError = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

const sandboxLeftovers = async (runDir: string, name: string): Promise<readonly string[]> => {
  const path = join(runDir, name);
  try {
    const hasTmp = (await readdir(path, { withFileTypes: true })).some(
      (entry) => entry.name === "tmp" && entry.isDirectory(),
    );
    return hasTmp ? await e2eDirectories(join(path, "tmp")) : [];
  } catch (error: unknown) {
    // A sandbox may vanish between the two directory listings.
    if (!isMissingPathError(error)) throw error;
    return [];
  }
};

/** E2E-owned leftovers inside one run directory; nothing outside it is read. */
const listLeftoverTempDirs = async (runDir: string): Promise<readonly string[]> => {
  const leftovers = await e2eDirectories(runDir);
  const sandboxes = (await readdir(runDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("codescan-test-root-"))
    .map((entry) => entry.name);
  const nested = await Promise.all(sandboxes.map((name) => sandboxLeftovers(runDir, name)));
  return [...leftovers, ...nested.flat()];
};

/** Robust main-module check: both sides go through realpath so a symlinked
 * entry point or a relative argv[1] cannot flip the answer. */
const isMain = ((): boolean => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(entry));
  } catch {
    return false;
  }
})();

const USAGE =
  "usage: node src/temp-dir.ts <run directory> | node src/temp-dir.ts --run <command> [args...]\n" +
  "The witness checks only the run directory it is given, never the shared tmpdir.\n";

/** Reports leftovers of one run directory. Resolves true when it is clean. */
const checkRunDir = async (runDir: string): Promise<boolean> => {
  // A failed listing is itself a failure of the check: report it instead of
  // exiting 0 on an unhandled rejection.
  const leftover = await listLeftoverTempDirs(runDir).catch((error: unknown) => {
    process.stderr.write(`e2e temp-directory check failed: ${String(error)}\n`);
    return undefined;
  });
  if (leftover === undefined) return false;
  if (leftover.length > 0) {
    process.stderr.write(
      `e2e left temp directories in ${runDir}: ${leftover.join(", ")}\n` +
        `The run directory is kept for inspection; remove it afterwards.\n`,
    );
    return false;
  }
  return true;
};

/** Runs `command` with TMPDIR set to a private run directory, then checks
 * only that directory. Exit code: the command's own when it fails, else 1 on
 * leftovers or a failed check, else 0. */
const runScoped = async (command: string, args: string[]): Promise<number> => {
  const runDir = await mkdtemp(join(tmpdir(), RUN_DIR_PREFIX));
  const exitCode = await new Promise<number>((done) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      env: { ...process.env, TMPDIR: runDir },
    });
    // The terminal delivers Ctrl-C to the child itself; a kill aimed at this
    // process alone has to be passed on, or the child would outlive it.
    process.on("SIGINT", () => undefined);
    (["SIGTERM", "SIGHUP"] as const).forEach((signal) => {
      process.on(signal, () => child.kill(signal));
    });
    child.on("error", (error) => {
      process.stderr.write(`e2e run failed to start ${command}: ${error.message}\n`);
      done(1);
    });
    child.on("close", (code, signal) => {
      if (signal !== null) process.stderr.write(`e2e run: ${command} ended with ${signal}\n`);
      done(code ?? 1);
    });
  });
  const clean = await checkRunDir(runDir);
  if (clean) await removeTempDir(runDir);
  if (exitCode !== 0) return exitCode;
  return clean ? 0 : 1;
};

const usageError = (): number => {
  process.stderr.write(USAGE);
  return 2;
};

const runCommand = async (args: readonly string[]): Promise<number> => {
  const [command, ...rest] = args;
  if (command === undefined) return usageError();
  return runScoped(command, rest);
};

const main = async (argv: readonly string[]): Promise<number> => {
  const [first, ...rest] = argv;
  if (first === "--run") return runCommand(rest);
  if (first === undefined) return usageError();
  return (await checkRunDir(first)) ? 0 : 1;
};

if (isMain) {
  process.exit(await main(process.argv.slice(2)));
}
