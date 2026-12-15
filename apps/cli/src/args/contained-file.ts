// Verified "open under a root directory" primitive shared by serve.ts
// (report dir) and ui/static.ts (dashboard bundle). The caller resolves
// the request path lexically under the root; this module then
// canonicalizes with realpath and re-checks containment on the canonical
// path — a symlink (the file itself or any parent) cannot escape — and
// opens + fstats so the streamed descriptor is the same dev+inode the
// stat() accepted: the stat→open rename window is closed. The leaf open
// carries O_NOFOLLOW|O_NONBLOCK, so a leaf swapped to a symlink or FIFO
// after canonicalization is refused outright instead of being followed,
// and a second realpath after the open re-verifies containment — an
// ancestor dir redirected in between and still in place is caught.
// Residual ceiling (unchanged): an ancestor swap applied after the
// first realpath and reverted before the post-open one — plus any swap
// that was already stable before it — is indistinguishable from a quiet
// tree without descriptor-relative opens (openat/RESOLVE_BENEATH), so a
// tree another program actively mutates must not be served at all.

import { O_NOFOLLOW, O_NONBLOCK, O_RDONLY } from "node:constants";
import type { Stats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { open, realpath, stat } from "node:fs/promises";
import { sep } from "node:path";

export const orUndefined = <T>(promise: Promise<T>): Promise<T | undefined> =>
  promise.then(
    (value) => value,
    () => undefined,
  );

export interface ContainedFile {
  /** Canonical path — use it for extension/MIME decisions. */
  readonly real: string;
  /** Verified open descriptor — stream from this, never re-open `real`. */
  readonly handle: FileHandle;
  /** fstat of the open descriptor (dev+ino already matched to stat). */
  readonly info: Stats;
}

/** "forbidden" = canonical path escaped the root (symlink/lexical) or the
 * post-open re-check found the canonical path redirected outside;
 * "missing" = absent, not a regular file, or the descriptor changed
 * underfoot — all cases where nothing may be served but the request was
 * not hostile. */
type ContainedOpen = ContainedFile | "missing" | "forbidden";

const insideRoot = (root: string, path: string): boolean =>
  path === root || path.startsWith(root + sep);

/** dev+inode identity of the pre-open stat vs the opened descriptor's
 * fstat — the stat→open rename window is closed only when they agree. */
const statMatches = (pinned: Stats | undefined, live: Stats | undefined): live is Stats =>
  live !== undefined && live.isFile() && pinned?.dev === live.dev && pinned.ino === live.ino;

const noFollowSupported = (): boolean => {
  // Without a usable O_NOFOLLOW the leaf cannot be pinned against a
  // post-check symlink swap — fail closed rather than serve unchecked. A
  // platform where the constant is absent exposes it as undefined, so the
  // check asks for a positive value instead of comparing with 0.
  const noFollow = O_NOFOLLOW as number | undefined;
  return noFollow !== undefined && noFollow > 0;
};

const openLeaf = async (real: string, info: Stats | undefined): Promise<FileHandle | undefined> => {
  if (!info?.isFile()) return undefined;
  // O_NOFOLLOW rejects a leaf swapped to a symlink since realpath;
  // O_NONBLOCK keeps a leaf swapped to a writerless FIFO from parking
  // open(2) — the fstat/isFile gate then rejects the non-regular fd.
  return orUndefined(open(real, O_RDONLY | O_NOFOLLOW | O_NONBLOCK));
};

const openVerified = async (
  real: string,
  info: Stats | undefined,
): Promise<{ readonly handle: FileHandle; readonly live: Stats } | undefined> => {
  const handle = await openLeaf(real, info);
  const live = handle === undefined ? undefined : await orUndefined(handle.stat());
  if (handle === undefined || !statMatches(info, live)) {
    await handle?.close();
    return undefined;
  }
  return { handle, live };
};

/**
 * Request-path tail shared by both static servers: realpath(abs) →
 * canonical containment re-check → stat → O_NOFOLLOW|O_NONBLOCK open →
 * fstat identity match → post-open realpath containment re-check.
 * `root` MUST be the canonical directory (callers realpath it first) and
 * `abs` a path the caller already resolved lexically under that root.
 */
const finalizeContained = async (
  root: string,
  real: string,
  opened: { readonly handle: FileHandle; readonly live: Stats },
): Promise<ContainedOpen> => {
  // Re-canonicalize the path the descriptor was opened through: an
  // ancestor dir swapped out between the first realpath and the open —
  // and left swapped — now resolves elsewhere. A vanished path or a
  // redirect that lands back inside the root (rename, in-root relink) is
  // "missing"; one that now escapes is "forbidden".
  const recheck = await orUndefined(realpath(real));
  if (recheck !== real) {
    await opened.handle.close();
    return recheck === undefined || insideRoot(root, recheck) ? "missing" : "forbidden";
  }
  return { real, handle: opened.handle, info: opened.live };
};

/**
 * Request-path tail shared by both static servers: realpath(abs) →
 * canonical containment re-check → stat → O_NOFOLLOW|O_NONBLOCK open →
 * fstat identity match → post-open realpath containment re-check.
 * `root` MUST be the canonical directory (callers realpath it first) and
 * `abs` a path the caller already resolved lexically under that root.
 */
export const openContainedFile = async (root: string, abs: string): Promise<ContainedOpen> => {
  const real = await orUndefined(realpath(abs));
  if (real === undefined) return "missing";
  if (!insideRoot(root, real)) return "forbidden";
  if (!noFollowSupported()) return "missing";
  const info = await orUndefined(stat(real));
  const opened = await openVerified(real, info);
  if (opened === undefined) return "missing";
  return finalizeContained(root, real, opened);
};
