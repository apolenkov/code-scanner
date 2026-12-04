// Temp-directory teardown for e2e tests. A plain `rm -rf` of a repo dir
// can lose to filesystem-object teardown on macOS after real git/gitleaks
// runs — the final cleanup of a scale corpus failed with ENOTEMPTY on
// `.git/info`. Node retries ENOTEMPTY/EBUSY/EPERM natively; force+recursive
// alone does not wait.
//
// This module doubles as the leftover-tempdir witness: the package's test
// and scale-smoke scripts end with `node src/temp-dir.ts`, which runs the
// check below after `vitest run` completes. Any e2e-owned directory left
// in os.tmpdir() or a direct Vitest sandbox tmp directory — including
// debris from an earlier crashed run — exits 1 and names the offenders. The prefix list is deliberately narrow: suites
// in other packages share tmpdir under `pnpm -r` (e.g.
// code-scanner-git-discovery-*) and must not be flagged here.

import { realpathSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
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

const e2eDirectories = async (root: string): Promise<string[]> =>
  (await readdir(root, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isDirectory() &&
        E2E_TEMP_PREFIXES.some((prefix) => entry.name.startsWith(prefix)),
    )
    .map((entry) => join(root, entry.name));

const listLeftoverTempDirs = async (): Promise<readonly string[]> => {
  const root = tmpdir();
  const leftovers = await e2eDirectories(root);
  const sandboxes = (await readdir(root, { withFileTypes: true })).filter(
    (entry) =>
      entry.isDirectory() && entry.name.startsWith("codescan-test-root-"),
  );
  for (const sandbox of sandboxes) {
    const path = join(root, sandbox.name);
    try {
      const hasTmp = (await readdir(path, { withFileTypes: true })).some(
        (entry) => entry.name === "tmp" && entry.isDirectory(),
      );
      if (hasTmp) leftovers.push(...(await e2eDirectories(join(path, "tmp"))));
    } catch (error: unknown) {
      // Concurrent teardown may remove a sandbox between directory listings.
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ))
        throw error;
    }
  }
  return leftovers;
};

/** Robust main-module check: both sides go through realpath so a symlinked
 * entry point or a relative argv[1] cannot flip the answer. */
const isMain = ((): boolean => {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return (
      realpathSync(fileURLToPath(import.meta.url)) ===
      realpathSync(resolve(entry))
    );
  } catch {
    return false;
  }
})();

if (isMain) {
  // A failed listing is itself a failure of the check: report it instead of
  // exiting 0 on an unhandled rejection.
  const leftover = await listLeftoverTempDirs().catch((error: unknown) => {
    process.stderr.write(`e2e temp-directory check failed: ${String(error)}\n`);
    process.exit(1);
  });
  if (leftover.length > 0) {
    process.stderr.write(
      `e2e left temp directories in ${tmpdir()}: ${leftover.join(", ")}\n`,
    );
    process.exit(1);
  }
}
