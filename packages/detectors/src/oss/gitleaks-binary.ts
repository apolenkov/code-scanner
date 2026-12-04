// Gitleaks binary identity (plan dashboard-history C4): the binary is
// PATH-resolved ONCE, realpath'ed and SHA-256'd, and the scan spawns that
// absolute path — a mid-run PATH edit cannot swap the binary under a stale
// name lookup (lookup drift). The digest feeds detector.version
// ("oss@0.3.0+gl:<hex>"), which flows into finding detectorVersion, the
// cache key and the resume fingerprint.
//
// Lookup mirrors execvp semantics: PATH entries are tried in order and the
// first executable regular file wins (a non-executable file or a directory
// named "gitleaks" is skipped, a dangling symlink fails stat and is
// skipped). Once a candidate is chosen it is the file a bare-name exec
// would have run — so a realpath/read failure on it fails closed to
// `undefined` rather than silently attesting a different PATH entry.
//
// Every filesystem touch goes through GitleaksBinaryDeps so a caller can
// prove zero access (fio-only mode never calls this at all). Binary bytes
// are hashed, never logged or stored — only the digest leaves this module.

import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { delimiter, join } from "node:path";

const GITLEAKS_BIN = "gitleaks";
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

/** The resolved identity of the gitleaks binary that will be spawned. */
export interface GitleaksBinary {
  /** Absolute realpath — spawned verbatim, never re-looked-up by name. */
  readonly path: string;
  /** SHA-256 hex digest of the file bytes at resolution time. */
  readonly sha256: string;
}

/** Injectable seams for {@link resolveGitleaksBinary}; defaults are the
 * real `node:fs` calls and `process.env`. A partial override still runs
 * the genuine lookup order — only the touched seam is stubbed. */
export interface GitleaksBinaryDeps {
  /** PATH value to search; default `process.env.PATH`. */
  readonly pathEnv?: string;
  /** PATHEXT value; consulted on win32 only. */
  readonly pathExt?: string;
  /** Platform for name rules; default `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /** statSync shape — only `isFile()` is consumed. */
  readonly stat?: (path: string) => { isFile: () => boolean };
  /** Executable check — throws when the mode is not granted. */
  readonly access?: (path: string, mode: number) => void;
  readonly realpath?: (path: string) => string;
  readonly readFile?: (path: string) => Uint8Array;
}

const isExecutableFile = (
  path: string,
  deps: Required<Pick<GitleaksBinaryDeps, "stat" | "access">>,
): boolean => {
  try {
    if (!deps.stat(path).isFile()) {
      return false;
    }
    deps.access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

const candidateNames = (
  platform: NodeJS.Platform,
  pathExt: string | undefined,
): readonly string[] =>
  platform === "win32"
    ? (pathExt ?? DEFAULT_PATHEXT)
        .split(";")
        .map((ext) => `${GITLEAKS_BIN}${ext.toLowerCase()}`)
    : [GITLEAKS_BIN];

/** First executable regular file matching the binary name in PATH order.
 * An empty PATH segment (an unset PATH, or a `::`/trailing colon) means the
 * current directory in execvp — deliberately NOT honoured here: the scan may
 * run from inside an untrusted checkout, where `./gitleaks` would be picked
 * up, hashed and spawned as the trusted binary. */
const firstExecutableOnPath = (
  names: readonly string[],
  pathEnv: string,
  deps: Required<Pick<GitleaksBinaryDeps, "stat" | "access">>,
): string | undefined => {
  for (const dir of pathEnv.split(delimiter)) {
    if (dir === "") continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (isExecutableFile(candidate, deps)) {
        return candidate;
      }
    }
  }
  return undefined;
};

/**
 * Resolves the gitleaks binary identity: PATH lookup → realpath → SHA-256
 * of the file bytes. Returns undefined when no executable file is found or
 * the chosen file cannot be hashed — the caller treats that as "missing"
 * and must not spawn a binary whose identity is unattested.
 */
export const resolveGitleaksBinary = (
  deps: GitleaksBinaryDeps = {},
): GitleaksBinary | undefined => {
  const fs = {
    stat: deps.stat ?? ((path: string) => statSync(path)),
    access: deps.access ?? accessSync,
    realpath: deps.realpath ?? realpathSync,
    readFile: deps.readFile ?? readFileSync,
  };
  const candidate = firstExecutableOnPath(
    candidateNames(deps.platform ?? process.platform, deps.pathExt),
    deps.pathEnv ?? process.env.PATH ?? "",
    fs,
  );
  if (candidate === undefined) {
    return undefined;
  }
  try {
    const path = fs.realpath(candidate);
    const sha256 = createHash("sha256").update(fs.readFile(path)).digest("hex");
    return { path, sha256 };
  } catch {
    // realpath/read failures fail closed: the file a bare-name exec would
    // run is unattestable, so the run reports the binary as missing.
    return undefined;
  }
};
