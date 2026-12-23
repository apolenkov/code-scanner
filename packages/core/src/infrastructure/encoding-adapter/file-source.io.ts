// Low-level read machinery of the file-source adapter: injectable fs
// primitives, attempt/result plumbing, and the stat+open+read+size guard —
// rooted only: O_NOFOLLOW open inside the realpath-pinned repo root after a
// per-component lstat walk of the original path. Item shaping and
// decode/hash live in the adapter.

import { O_NOFOLLOW, O_NONBLOCK, O_RDONLY } from "node:constants";
import { isAbsolute, relative, resolve, sep } from "node:path";

import type { DiscoveredEntry } from "../../application/cache-deferred/discovery.port.js";
import type {
  FileSourceError,
  FileSourceErrorCode,
  ReadFileItemOptions,
} from "../../application/cache-deferred/file-source.port.js";
import type { SkipReason } from "../../domain/baseline/file-item.js";
import { type CappedReader, readCapped } from "../git-discovery/read-capped.js";

const FILE_STAT_FAILED: FileSourceErrorCode = "file-stat-failed";
const FILE_READ_FAILED: FileSourceErrorCode = "file-read-failed";
const SECURE_ACCESS_UNAVAILABLE = "secure file access unavailable";

interface FileSourceStat {
  readonly size: number;
  /** dev+inode identity of the stat'ed object — real fs Stats carry them;
   * fakes may omit both, in which case the inode check is skipped. */
  readonly dev?: number;
  readonly ino?: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

interface OpenFileHandle extends CappedReader {
  stat(): Promise<FileSourceStat>;
  close(): Promise<void>;
}

/** Injectable fs primitives. `lstat`, not `stat`: a tracked path with mode
 * 100644 whose working copy — or any parent component — was swapped for a
 * symlink must not be read outside the repo. `realpath` and `open` are
 * mandatory: rooted reads always canonicalize and open no-follow. */
export interface FileSourceDeps {
  readonly lstat: (absPath: string) => Promise<FileSourceStat>;
  readonly realpath: (absPath: string) => Promise<string>;
  readonly open: (absPath: string, flags: number) => Promise<OpenFileHandle>;
}

/** ENOENT syscall code — a tracked path absent on disk (sparse checkout /
 * removed working copy) is a skip, not an error. Classified by the error
 * code, never by sniffing the message text. */
const isMissing = (error: FileSourceError): boolean =>
  error.syscall === "ENOENT" || error.syscall === "ENOTDIR";

const isSymlinkError = (error: FileSourceError): boolean => error.syscall === "ELOOP";

type Attempt<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: FileSourceError };

const syscallOf = (error: unknown): string | undefined =>
  typeof error === "object" &&
  error !== null &&
  typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : undefined;

const attempt = async <T>(fn: () => Promise<T>, code: FileSourceErrorCode): Promise<Attempt<T>> => {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    const syscall = syscallOf(error);
    return {
      ok: false,
      error: {
        code,
        message: code,
        ...(syscall === undefined ? {} : { syscall }),
      },
    };
  }
};

type ReadBufferResult =
  | { readonly ok: true; readonly buf: Buffer }
  | { readonly ok: false; readonly reason: SkipReason }
  | { readonly ok: false; readonly error: FileSourceError };
type ReadBufferFailure = Extract<ReadBufferResult, { readonly ok: false }>;

const accessFailure = (error: FileSourceError): ReadBufferFailure => {
  if (isMissing(error)) {
    return { ok: false, reason: "missing" };
  }
  if (isSymlinkError(error)) {
    return { ok: false, reason: "symlink" };
  }
  return { ok: false, error };
};

const secureUnavailable = (code: FileSourceErrorCode = FILE_STAT_FAILED): ReadBufferFailure => ({
  ok: false,
  error: {
    code,
    message: SECURE_ACCESS_UNAVAILABLE,
  },
});

/** dev+inode identity compare — true unless both sides carry inode data
 * and disagree (the opened descriptor is not the stat-pinned inode). */
const sameInode = (pinned: FileSourceStat, live: FileSourceStat): boolean =>
  pinned.dev === undefined ||
  live.dev === undefined ||
  pinned.ino === undefined ||
  live.ino === undefined
    ? true
    : pinned.dev === live.dev && pinned.ino === live.ino;

const statFailure = (
  stats: FileSourceStat,
  maxFileBytes: number,
  pinned?: FileSourceStat,
): ReadBufferFailure | undefined => {
  if (!stats.isFile()) {
    return { ok: false, reason: "symlink" };
  }
  // docs/adr/0003 hardening (mirrors serve.ts): a rename in the
  // realpath→open window lands on a different inode — the verified
  // object is gone, so classify like a deleted file, not an error.
  if (pinned !== undefined && !sameInode(pinned, stats)) {
    return { ok: false, reason: "missing" };
  }
  if (stats.size > maxFileBytes) {
    return { ok: false, reason: "size" };
  }
  return undefined;
};

const readOpenedContent = async (
  handle: OpenFileHandle,
  maxFileBytes: number,
  pinned?: FileSourceStat,
): Promise<ReadBufferResult> => {
  const statOutcome = await attempt(() => handle.stat(), FILE_STAT_FAILED);
  if (!statOutcome.ok) {
    return accessFailure(statOutcome.error);
  }
  const failure = statFailure(statOutcome.value, maxFileBytes, pinned);
  if (failure !== undefined) {
    return failure;
  }
  const readOutcome = await attempt(() => readCapped(handle, maxFileBytes + 1), FILE_READ_FAILED);
  if (!readOutcome.ok) {
    return accessFailure(readOutcome.error);
  }
  return readOutcome.value.byteLength > maxFileBytes
    ? { ok: false, reason: "size" }
    : { ok: true, buf: readOutcome.value };
};

const readOpenedFile = async (
  handle: OpenFileHandle,
  maxFileBytes: number,
  pinned?: FileSourceStat,
): Promise<ReadBufferResult> => {
  const result = await readOpenedContent(handle, maxFileBytes, pinned);
  const closeOutcome = await attempt(() => handle.close(), FILE_READ_FAILED);
  return !closeOutcome.ok && result.ok ? accessFailure(closeOutcome.error) : result;
};

/** Canonical path.relative containment — the resolved path must be strictly
 * inside root (a same-as-root or escaping relative is rejected). Shared by
 * the lexical and the realpath checks. */
const isWithinRoot = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

interface RootedFilePath {
  readonly ok: true;
  readonly absPath: string;
  readonly pinned: FileSourceStat;
}

type RootedFilePathOutcome = RootedFilePath | ReadBufferFailure;

/** repo-relative path of the entry, checked lexically: absPath must resolve
 * strictly inside rootDir and agree with resolve(rootDir, entry.path). */
const repoRelativePath = (entry: DiscoveredEntry, rootDir: string): string | undefined => {
  const resolvedRoot = resolve(rootDir);
  const absPath = resolve(entry.absPath);
  return isWithinRoot(resolvedRoot, absPath) && resolve(resolvedRoot, entry.path) === absPath
    ? relative(resolvedRoot, absPath)
    : undefined;
};

/** Per-component lstat walk of the ORIGINAL path inside the canonical
 * root: every parent must be a real directory (no symlink component —
 * including internal ones that canonical containment alone would wave
 * through) and the leaf a regular non-symlink file. The leaf stat pins the
 * inode the no-follow open must land on. */
interface PinnedLeaf {
  readonly ok: true;
  readonly pinned: FileSourceStat;
}

type PinnedOutcome = PinnedLeaf | ReadBufferFailure;

const walkComponent = async (
  componentPaths: readonly string[],
  index: number,
  deps: FileSourceDeps,
): Promise<PinnedOutcome> => {
  const componentPath = componentPaths[index];
  if (componentPath === undefined) return { ok: false, reason: "missing" };
  const leaf = index === componentPaths.length - 1;
  const outcome = await attempt(() => deps.lstat(componentPath), FILE_STAT_FAILED);
  if (!outcome.ok) return accessFailure(outcome.error);
  const stat = outcome.value;
  const wrongType = stat.isSymbolicLink() || (leaf ? !stat.isFile() : !stat.isDirectory());
  if (wrongType) return { ok: false, reason: "symlink" };
  return leaf ? { ok: true, pinned: stat } : walkComponent(componentPaths, index + 1, deps);
};

const pinLeafStat = async (
  rootPath: string,
  relativePath: string,
  deps: FileSourceDeps,
): Promise<PinnedOutcome> => {
  const segments = relativePath.split(sep);
  const componentPaths = segments.map((_, index) =>
    resolve(rootPath, ...segments.slice(0, index + 1)),
  );
  return walkComponent(componentPaths, 0, deps);
};

/** Canonical containment of the resolved leaf: a symlinked component that
 * raced in after the walk still cannot escape the root undetected. */
const escapeFailure = async (
  rootPath: string,
  absRealPath: string,
  deps: FileSourceDeps,
): Promise<ReadBufferFailure | undefined> => {
  const outcome = await attempt(() => deps.realpath(absRealPath), FILE_STAT_FAILED);
  if (!outcome.ok) return accessFailure(outcome.error);
  return isWithinRoot(rootPath, outcome.value) ? undefined : { ok: false, reason: "symlink" };
};

/** Lexical + canonical containment and the component walk: returns the
 * verified original path and its pinned leaf stat, or a failure. */
const resolveRootedFilePath = async (
  entry: DiscoveredEntry,
  rootDirValue: string,
  deps: FileSourceDeps,
): Promise<RootedFilePathOutcome> => {
  const relativePath = repoRelativePath(entry, rootDirValue);
  if (relativePath === undefined) {
    return { ok: false, reason: "symlink" };
  }
  const rootOutcome = await attempt(() => deps.realpath(resolve(rootDirValue)), FILE_STAT_FAILED);
  if (!rootOutcome.ok) {
    return accessFailure(rootOutcome.error);
  }
  const rootPath = rootOutcome.value;
  const absRealPath = resolve(rootPath, relativePath);

  // Component walk on the original spelling — pins the leaf inode and
  // rejects symlink parents inside or outside the root.
  const pinnedOutcome = await pinLeafStat(rootPath, relativePath, deps);
  if (!pinnedOutcome.ok) {
    return pinnedOutcome;
  }

  const escaped = await escapeFailure(rootPath, absRealPath, deps);
  if (escaped !== undefined) {
    return escaped;
  }
  return { ok: true, absPath: absRealPath, pinned: pinnedOutcome.pinned };
};

interface RootedReadRequest {
  readonly entry: DiscoveredEntry;
  readonly opts: ReadFileItemOptions;
  readonly rootDir: string;
  readonly deps: FileSourceDeps;
}

const readBufferWithinRoot = async (request: RootedReadRequest): Promise<ReadBufferResult> => {
  if (O_NOFOLLOW === 0) {
    return secureUnavailable(FILE_READ_FAILED);
  }
  const { entry, opts, rootDir, deps } = request;
  const rootedFile = await resolveRootedFilePath(entry, rootDir, deps);
  if (!rootedFile.ok) {
    return rootedFile;
  }

  // The pinned leaf stat comes from the component walk; the opened
  // descriptor must be that same inode — a parent-dir swap in the
  // lstat→open window is refused. O_NONBLOCK rides with the no-follow
  // open: a leaf swapped to a FIFO after the walk would otherwise park
  // open(2) on a writer that never comes, and the fstat/inode checks
  // still reject the non-regular descriptor that O_NONBLOCK lets
  // through. Residual: a swap that is stable from before lstat through
  // open is undetectable without openat/RESOLVE_BENEATH — same as
  // serve.ts.
  const openOutcome = await attempt(
    () => deps.open(rootedFile.absPath, O_RDONLY | O_NOFOLLOW | O_NONBLOCK),
    FILE_READ_FAILED,
  );
  return openOutcome.ok
    ? readOpenedFile(openOutcome.value, opts.maxFileBytes, rootedFile.pinned)
    : accessFailure(openOutcome.error);
};

/** Rooted stat + open + read + size guard — everything before decode.
 * `opts.rootDir` is mandatory: every tracked read is confined to the scan
 * root; there is no unrooted path. */
export const readBuffer = async (
  entry: DiscoveredEntry,
  opts: ReadFileItemOptions,
  deps: FileSourceDeps,
): Promise<ReadBufferResult> => readBufferWithinRoot({ entry, opts, rootDir: opts.rootDir, deps });
