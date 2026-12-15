// Finding-context blob source (ADR 0018): secret-type blocklist, git
// blob read without a shell, decode like the scan, sha256 of decoded text.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";

import { decodeFile, safeChildEnv } from "@codescan/core";

import { isUiApiError, UiApiError } from "../add-stream/api.js";
import type { UiRouteContext } from "../resume/routes.js";

export type ContextBlobReader = (
  repoRoot: string,
  headSha: string,
  path: string,
) => Promise<Buffer>;

const CONTEXT_MAX_BYTES = 1_048_576;
const CONTEXT_MAX_BUFFER = CONTEXT_MAX_BYTES + 1;
const CONTEXT_GIT_TIMEOUT_MS = 10_000;
const REGULAR_FILE_MODE = 0o10_0644;
const EXECUTABLE_FILE_MODE = 0o10_0755;
const CODE_TOO_LARGE = "context-too-large";
const CODE_UNAVAILABLE = "context-unavailable";
const CODE_BINARY = "context-binary";
const CODE_NOT_FOUND = "not-found";
const MSG_TOO_LARGE = "file is over 1 MiB";
const MSG_UNAVAILABLE = "file content is unavailable";
const MSG_BINARY = "file has no displayable text";
const MSG_NOT_IN_SCAN = "file is not in this scan";
const MSG_NO_MANIFEST = "the original tracked-file set is unavailable";
const MSG_NO_TARGET = "scan target is unavailable";

/** Basename blocklist for never-displayed secret files (one list). */
const REFUSED_SUFFIXES: readonly string[] = [
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".kdbx",
  ".gpg",
  ".asc",
  ".ovpn",
  ".keystore",
  ".p8",
  ".ppk",
  ".tfstate",
];
const REFUSED_NAMES: ReadonlySet<string> = new Set([
  ".netrc",
  ".pgpass",
  ".htpasswd",
  ".env",
  ".npmrc",
  "credentials",
  ".git-credentials",
  ".pypirc",
  ".s3cfg",
  ".boto",
  ".dockercfg",
]);
const REFUSED_PREFIXES: readonly string[] = [
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
  "secrets.",
];
const ENV_FRAGMENT = ".env.";
const ENV_SUFFIX = ".env";

/** Case-insensitive: `fixture.PEM` and `.ENV` are the same secrets as their
 * lowercase spellings, and a case-sensitive list would show them in plain text. */
export const isRefusedBasename = (original: string): boolean => {
  const base = original.toLowerCase();
  return (
    base.includes(ENV_FRAGMENT) ||
    base.endsWith(ENV_SUFFIX) ||
    REFUSED_NAMES.has(base) ||
    REFUSED_PREFIXES.some((prefix) => base.startsWith(prefix)) ||
    REFUSED_SUFFIXES.some((suffix) => base.endsWith(suffix))
  );
};

const REGULAR_MODES: ReadonlySet<number> = new Set([REGULAR_FILE_MODE, EXECUTABLE_FILE_MODE]);

const execFileAsync = promisify(execFile);

const classifyBlobError = (error: unknown): UiApiError => {
  const code = error instanceof Error && "code" in error ? error.code : "";
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return new UiApiError(CODE_TOO_LARGE, MSG_TOO_LARGE);
  }
  return new UiApiError(CODE_UNAVAILABLE, MSG_UNAVAILABLE);
};

/** Production blob source: `git cat-file blob` without a shell. */
const readContextBlobFromGit: ContextBlobReader = async (repoRoot, headSha, path) => {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-c", "core.fsmonitor=false", "cat-file", "blob", `${headSha}:./${path}`],
      {
        cwd: repoRoot,
        encoding: "buffer",
        maxBuffer: CONTEXT_MAX_BUFFER,
        timeout: CONTEXT_GIT_TIMEOUT_MS,
        killSignal: "SIGKILL",
        env: safeChildEnv(),
      },
    );
    return stdout instanceof Buffer ? stdout : Buffer.from(stdout);
  } catch (error: unknown) {
    throw classifyBlobError(error);
  }
};

export interface BlobTextInput {
  readonly ctx: UiRouteContext;
  readonly repoRoot: string;
  readonly headSha: string;
  readonly path: string;
}

export const readBlobText = async ({
  ctx,
  repoRoot,
  headSha,
  path,
}: BlobTextInput): Promise<{ readonly text: string; readonly fileSha: string }> => {
  const reader = ctx.readContextBlob ?? readContextBlobFromGit;
  const buf = await reader(repoRoot, headSha, path).catch((error: unknown) => {
    throw isUiApiError(error) ? error : new UiApiError(CODE_UNAVAILABLE, MSG_UNAVAILABLE);
  });
  if (buf.byteLength > CONTEXT_MAX_BYTES) {
    throw new UiApiError(CODE_TOO_LARGE, MSG_TOO_LARGE);
  }
  const decoded = decodeFile(buf);
  if (!decoded.ok) {
    throw new UiApiError(CODE_BINARY, MSG_BINARY);
  }
  return {
    text: decoded.text,
    fileSha: createHash("sha256").update(decoded.text, "utf8").digest("hex"),
  };
};

export const resolveRepoRoot = async (targetDir: string): Promise<string> => {
  try {
    return await realpath(targetDir);
  } catch {
    throw new UiApiError(CODE_UNAVAILABLE, MSG_NO_TARGET);
  }
};

export const checkManifestEntry = (
  ctx: UiRouteContext,
  scanId: string,
  path: string,
): string | undefined => {
  const entry = ctx.store.manifestEntry(scanId, path);
  if (entry === undefined) {
    throw new UiApiError(CODE_UNAVAILABLE, MSG_NO_MANIFEST);
  }
  if (entry === null || !REGULAR_MODES.has(entry.mode)) {
    throw new UiApiError(CODE_NOT_FOUND, MSG_NOT_IN_SCAN);
  }
  return entry.sha256;
};
