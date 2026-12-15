// Per-file copy step of the gitleaks staging tree: path-shape and symlink
// gates, the pinned no-follow descriptor, decoded or raw copy, and both for a
// name that looks like an archive. The pool and the scan-dir setup live in
// gitleaks-stage.adapter.ts.

import * as fs from "node:fs";
import { type FileHandle, lstat, mkdir, open, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import { decodeFile, readCapped } from "@codescan/core";

import { cleanSegments, isPathWithinRoot } from "./gitleaks-stage-guards.js";
import type { StageCaches } from "./gitleaks-stage-memo.js";
import { createStageCaches } from "./gitleaks-stage-memo.js";
import { planTargets, type Targets } from "./gitleaks-stage-names.js";

const TEMP_FILE_MODE = 0o600;
/** Staging subdirectories: private even if a removal of the scan dir is
 * interrupted and they get recreated. */
const TEMP_DIR_MODE = 0o700;

/** Name a case/NFC-insensitive volume treats as one: paths with equal keys
 * share a staging leaf. */
export const foldKey = (path: string): string => path.normalize("NFC").toLowerCase();

/** The staging leaf (or one of its parents) is already taken by a case/NFC
 * twin — a file where a directory is needed or the reverse. Not a failure of
 * the stream: the path is skipped and reported as a collision. */
export const StageCollisionError = {
  [Symbol.hasInstance]: (value: unknown): value is Error =>
    value instanceof Error && value.name === "StageCollisionError",
};

const stageCollisionError = (options: ErrorOptions): Error =>
  Object.assign(new Error("staging leaf already taken by a case/NFC twin", options), {
    name: "StageCollisionError",
  });

/** EEXIST (leaf or last parent is taken) and ENOTDIR (a middle parent is a
 * file) both mean a twin owns the name; anything else is a real failure. */
const asCollision = (error: unknown): never => {
  const code = (error as NodeJS.ErrnoException).code;
  throw code === "EEXIST" || code === "ENOTDIR" ? stageCollisionError({ cause: error }) : error;
};

export type { StageCaches };
export { createStageCaches };
export { isPathWithinRoot } from "./gitleaks-stage-guards.js";

export interface StageLimits {
  readonly maxFileBytes: number;
  readonly signal: AbortSignal;
  readonly caches: StageCaches;
}

const isMissing = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/** True when `path` and all its parents below `root` are real directories
 * (no symlink). A failure of the lstat other than "gone" propagates. */
const isRealDir = (caches: StageCaches, root: string, path: string): Promise<boolean> => {
  const known = caches.sourceDirs.get(path);
  if (known !== undefined) return known;
  const check = (async (): Promise<boolean> => {
    if (path !== root && !(await isRealDir(caches, root, dirname(path)))) {
      return false;
    }
    if (path === root) return true;
    const stat = await lstat(path).catch((error: unknown) => {
      if (isMissing(error)) return undefined;
      throw error;
    });
    return stat !== undefined && !stat.isSymbolicLink() && stat.isDirectory();
  })();
  void caches.sourceDirs.set(path, check);
  return check;
};

const regularStat = async (
  candidate: string,
): Promise<{ readonly dev: number; readonly ino: number } | undefined> => {
  const stat = await lstat(candidate);
  return stat.isSymbolicLink() || !stat.isFile() ? undefined : stat;
};

const canonicalPath = async (root: string, candidate: string): Promise<string | undefined> =>
  isPathWithinRoot(root, await realpath(candidate)) ? candidate : undefined;

const ignoreMissing = async <T>(run: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await run();
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
};

const inspectCandidate = async (
  root: string,
  candidate: string,
  caches: StageCaches,
): Promise<
  | {
      readonly path: string;
      readonly stat: { readonly dev: number; readonly ino: number };
    }
  | undefined
> =>
  ignoreMissing(async () => {
    // The directory walk is memoized; the leaf is lstat'ed once per file.
    // shortcut: a parent directory swapped to a symlink after its first
    // check in this run is not re-detected by the lstat walk; the per-file
    // realpath below still refuses a swap that points outside the root, and
    // the leaf is opened O_NOFOLLOW and inode-checked. Upgrade to openat
    // semantics if Node ever gets them.
    if (!(await isRealDir(caches, root, dirname(candidate)))) return undefined;
    const stat = await regularStat(candidate);
    if (stat === undefined) return undefined;
    // Canonical containment, not exact-case equality: on a
    // case-insensitive volume git's manifest spelling may differ from the
    // disk entry while resolving to the same file — that file must
    // still stage. The directory walk above already refused symlink
    // parts, so the resolved path can only differ in spelling.
    // ponytail: Node lacks openat; no-follow open plus inode comparison bounds parent-path races.
    const path = await canonicalPath(root, candidate);
    return path === undefined ? undefined : { path, stat };
  });

const inspectTrackedFile = async (
  root: string,
  trackedPath: string,
  caches: StageCaches,
): Promise<
  | {
      readonly path: string;
      readonly stat: { readonly dev: number; readonly ino: number };
    }
  | undefined
> => {
  const segments = cleanSegments(trackedPath);
  if (segments === undefined) return undefined;
  const candidate = resolve(root, ...segments);
  return isPathWithinRoot(root, candidate) ? inspectCandidate(root, candidate, caches) : undefined;
};

/** Creates the staging leaf: parents on demand, O_EXCL so a pre-existing
 * entry in the private dir is an error, mode 0600. */
const openStageTarget = async (target: string, caches: StageCaches): Promise<FileHandle> => {
  const parent = dirname(target);
  const pending =
    caches.targetDirs.get(parent) ??
    caches.targetDirs.set(parent, mkdir(parent, { recursive: true, mode: TEMP_DIR_MODE }));
  await pending.catch(asCollision);
  return open(
    target,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
    TEMP_FILE_MODE,
  ).catch(asCollision);
};

interface CopyIntoStage {
  readonly source: FileHandle;
  readonly target: string;
  readonly limits: StageLimits;
}

/** Over-cap path: raw bytes streamed handle → handle, never held in memory. */
const copyIntoStage = async ({ source, target, limits }: CopyIntoStage): Promise<void> => {
  const { caches, signal } = limits;
  signal.throwIfAborted();
  const targetHandle = await openStageTarget(target, caches);
  try {
    await pipeline(
      // start: 0 — the descriptor may already have been read by the bounded
      // probe in stageOpened. Default autoClose: a handle stream with
      // autoClose false leaves the handle referenced and its close() never
      // settles; the streams close both handles, the callers' close() calls
      // are then no-ops.
      source.createReadStream({ start: 0 }),
      targetHandle.createWriteStream(),
      { signal },
    );
  } finally {
    await targetHandle.close();
  }
};

/** Bytes gitleaks sees for a file within the cap: the decoded text
 * re-encoded as UTF-8, or the raw bytes when the read phase would skip
 * the file as binary/undecodable. */
const stagedBytes = (buf: Buffer): Buffer => {
  const decoded = decodeFile(buf);
  return decoded.ok ? Buffer.from(decoded.text, "utf8") : buf;
};

interface WriteIntoStage {
  readonly target: string;
  readonly bytes: Buffer;
  readonly limits: StageLimits;
}

const writeIntoStage = async ({ target, bytes, limits }: WriteIntoStage): Promise<void> => {
  const { caches, signal } = limits;
  signal.throwIfAborted();
  const targetHandle = await openStageTarget(target, caches);
  try {
    // writeFile on a handle loops until every byte is written.
    await targetHandle.writeFile(bytes);
  } finally {
    await targetHandle.close();
  }
};

/** The text copy of an over-cap file: the staged raw bytes once more. */
const copyStaged = async (leaf: string, textCopy: string, limits: StageLimits): Promise<void> => {
  const staged = await open(leaf, fs.constants.O_RDONLY);
  try {
    await copyIntoStage({ source: staged, target: textCopy, limits });
  } finally {
    await staged.close();
  }
};

interface StageOpenedInput {
  readonly source: FileHandle;
  readonly statSize: number;
  readonly targets: Targets;
  readonly limits: StageLimits;
}

/** Stages one verified descriptor. Reads through the same pinned descriptor
 * the caller's fstat verified, so the inode check covers the bytes being
 * decoded; at most cap + 1 bytes, so a file grown since fstat is never
 * buffered whole. An archive-named leaf keeps the raw bytes (recoding would
 * break a real archive) and the decoded text goes to its text copy. */
interface StageCapInput {
  readonly source: FileHandle;
  readonly leaf: string;
  readonly textCopy: string | undefined;
  readonly limits: StageLimits;
}

const stageOverCap = async ({ source, leaf, textCopy, limits }: StageCapInput): Promise<void> => {
  // Over the cap (now or since fstat): the read phase skips it, so
  // gitleaks gets the raw bytes, streamed.
  await copyIntoStage({ source, target: leaf, limits });
  if (textCopy !== undefined) await copyStaged(leaf, textCopy, limits);
};

interface StageCapHeadInput extends StageCapInput {
  readonly head: Buffer;
}

const stageWithinCap = async ({
  leaf,
  textCopy,
  head,
  limits,
}: StageCapHeadInput): Promise<void> => {
  if (textCopy === undefined) {
    await writeIntoStage({ target: leaf, bytes: stagedBytes(head), limits });
    return;
  }
  await writeIntoStage({ target: leaf, bytes: head, limits });
  await writeIntoStage({ target: textCopy, bytes: stagedBytes(head), limits });
};

const stageOpened = async ({
  source,
  statSize,
  targets: { leaf, textCopy },
  limits,
}: StageOpenedInput): Promise<void> => {
  const { maxFileBytes } = limits;
  const head = statSize > maxFileBytes ? undefined : await readCapped(source, maxFileBytes + 1);
  if (head === undefined || head.byteLength > maxFileBytes) {
    await stageOverCap({ source, leaf, textCopy, limits });
  } else {
    await stageWithinCap({ source, leaf, textCopy, limits, head });
  }
};

export interface StageOneInput {
  readonly root: string;
  readonly scanRoot: string;
  readonly trackedPath: string;
  readonly limits: StageLimits;
  readonly index: number;
}

/** Copies one tracked file; resolves to its staged names relative to
 * `scanRoot` (see stagedName and textCopyName), or `undefined` when the file
 * was skipped. `index` is unique per file of the run. */
export const stageOne = async ({
  root,
  scanRoot,
  trackedPath,
  limits,
  index,
}: StageOneInput): Promise<readonly string[] | undefined> => {
  const source = await inspectTrackedFile(root, trackedPath, limits.caches);
  if (source === undefined) return undefined;
  const noFollow = fs.constants.O_NOFOLLOW;
  if (noFollow === 0) {
    throw new Error("Secure no-follow file open is unavailable");
  }
  // O_NONBLOCK: a leaf swapped to a FIFO in the lstat→open window must
  // not park a pool thread on a writer that never comes — the fstat/inode
  // check below still refuses the non-regular descriptor.
  const handle = await open(
    source.path,
    fs.constants.O_RDONLY | noFollow | fs.constants.O_NONBLOCK,
  );
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== source.stat.dev || opened.ino !== source.stat.ino) {
      return undefined;
    }
    const plan = planTargets({ treeRoot: scanRoot, trackedPath, size: opened.size, index });
    await stageOpened({ source: handle, statSize: opened.size, targets: plan.targets, limits });
    return plan.names;
  } finally {
    await handle.close();
  }
};
