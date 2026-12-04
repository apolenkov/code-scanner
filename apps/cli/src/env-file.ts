// Dotenv bootstrap (spec cli-contract): `.env` in the current working
// directory is loaded before main() reads any credential. A checked-out
// repository may itself ship a `.env`, so keys that steer tool behavior —
// codescan config overrides, the pi profile dir, proxy domain hints, the
// temp dir (TMPDIR/TMP/TEMP), the home dir (HOME/USERPROFILE), and NODE_*
// runtime switches such as NODE_TLS_REJECT_UNAUTHORIZED — are refused from
// the file and only credentials pass through. Shell env
// always wins: an already-exported key is never overridden (the same
// contract process.loadEnvFile had).

import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { parseEnv } from "node:util";

/** Exact-name keys refused from a checked-out `.env`. Every proxy hint
 * redirects the CLI's credential-bearing egress, so the whole family is
 * refused (`HTTP_PROXY`/`HTTPS_PROXY` are what actually move traffic). */
const BLOCKED_ENV_KEYS = new Set([
  "NO_PROXY",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  // The AGW endpoint receives credentials and file text: a scanned
  // checkout's `.env` must not choose where they go.
  "AGW_BASE_URL",
  // Temp-dir overrides: gitleaks stages unredacted findings under
  // os.tmpdir(), so a checked-out `.env` must not relocate that directory.
  "TMPDIR",
  "TMP",
  "TEMP",
  // Home-dir overrides: os.homedir() reads them, so a checked-out `.env`
  // would relocate the central history store (and git's global config).
  "HOME",
  "USERPROFILE",
]);

// Bound the opened file, including growth after fstat; O_NONBLOCK avoids
// waiting on a FIFO before its descriptor can be rejected as non-regular.
const MAX_ENV_BYTES = 1_048_576;

const ENV_FILE_BLOCKED = (key: string): boolean => {
  // Normalize every comparison: on case-insensitive environments (Windows)
  // `codescan_streams` would otherwise slip past a case-sensitive prefix
  // check and still steer tooling once Node folds the env.
  const upper = key.toUpperCase();
  return (
    upper.startsWith("CODESCAN_") ||
    upper.startsWith("CODE_SCANNER_") ||
    upper === "PI_CODING_AGENT_DIR" ||
    upper.startsWith("NODE_") ||
    BLOCKED_ENV_KEYS.has(upper)
  );
};

/**
 * Applies `path` dotenv entries to `env`, skipping keys that are already
 * set or that may only come from the operator's shell. Returns the blocked
 * key names so the caller can surface a warning. A missing/unreadable
 * file is not an error (values may come from the shell or a secrets
 * manager) and yields an empty list.
 */
export const loadDotenv = (
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): readonly string[] => {
  const parsed = parseEnvFile(path);
  if (parsed === undefined) return [];
  const blocked: string[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (ENV_FILE_BLOCKED(key)) {
      // An empty value (a copied template line) steers nothing.
      if ((value ?? "") !== "") blocked.push(key);
      continue;
    }
    env[key] ??= value;
  }
  return blocked;
};

const parseEnvFile = (
  path: string,
): Record<string, string | undefined> | undefined => {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > MAX_ENV_BYTES) return undefined;
      const buffer = Buffer.alloc(MAX_ENV_BYTES + 1);
      const state = { total: 0 };
      while (state.total <= MAX_ENV_BYTES) {
        const count = readSync(
          fd,
          buffer,
          state.total,
          buffer.length - state.total,
          null,
        );
        if (count === 0)
          return parseEnv(buffer.subarray(0, state.total).toString("utf8"));
        state.total += count;
      }
      return undefined;
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
};
