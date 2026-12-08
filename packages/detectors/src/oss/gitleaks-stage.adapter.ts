// Private scan tree for gitleaks: only tracked regular files are copied.
// A file within the read-phase size cap is staged as its decoded text
// re-encoded in UTF-8 (strict UTF-8 → cp1251 — the same text every other
// stream gets; spec detector-oss-rules: gitleaks over the tracked set), so
// corp rules written in UTF-8 match cp1251 sources too. Binary and
// undecodable files keep their raw bytes, and files over the cap stream
// raw without ever being held in memory — gitleaks is the only engine
// covering them.

import * as fs from "node:fs";
import { join } from "node:path";

import {
  foldKey,
  isPathWithinRoot,
  StageCollisionError,
  type StageLimits,
  stageOne,
} from "./gitleaks-stage-copy.js";
import { stagedName } from "./gitleaks-stage-names.js";

export { isPathWithinRoot } from "./gitleaks-stage-copy.js";

/** Files copied at once. fs/promises work runs on the libuv pool (4 threads
 * by default), so more than a few times that only queues. Memory peak: up
 * to this many files of maxFileBytes held (and decoded) at the same time. */
const STAGE_CONCURRENCY = 8;
const SOURCE_DIR = "source";
const UNPACK_DIR = "unpack";
const PRIVATE_DIR_MODE = 0o700;
/** Tracked files live one level below the gitleaks source root. gitleaks
 * honours a `.gitleaksignore` only at the source root (nested ones are
 * ignored), so a scanned repo cannot suppress its own findings with one. */
export const TREE_DIR = "repo";

export interface ScanPaths {
  /** gitleaks source root and cwd; holds only `TREE_DIR`. */
  readonly scanRoot: string;
  /** Where tracked files are staged: `<scanRoot>/repo`. */
  readonly treeRoot: string;
  readonly configPath: string;
  readonly reportPath: string;
  /** TMPDIR of the gitleaks child: where it unpacks archives. Inside the
   * private dir (so a killed run leaves nothing behind) and beside, never
   * under, the scan root (so the unpacked bytes are not scanned again). */
  readonly unpackPath: string;
}

// `gitleaks dir` recursively reads its root before result filtering — the
// staging tree, the corp-TOML and the report all live under the private dir.
const scanPaths = (dir: string): ScanPaths => {
  const scanRootPath = join(dir, SOURCE_DIR);
  fs.mkdirSync(scanRootPath);
  fs.mkdirSync(join(scanRootPath, TREE_DIR));
  const unpackPath = join(dir, UNPACK_DIR);
  fs.mkdirSync(unpackPath, { mode: PRIVATE_DIR_MODE });
  return {
    // macOS TMPDIR commonly uses a /var alias for /private/var. Use the
    // canonical path for cwd and report matching so absolute paths agree.
    scanRoot: fs.realpathSync(scanRootPath),
    treeRoot: fs.realpathSync(join(scanRootPath, TREE_DIR)),
    configPath: join(dir, "corp-gitleaks.toml"),
    reportPath: join(dir, "report.json"),
    unpackPath: fs.realpathSync(unpackPath),
  };
};

type ScanStage =
  | { readonly ok: true; readonly repoRoot: string; readonly paths: ScanPaths }
  | {
      readonly ok: false;
      readonly code: "oss-gitleaks-staging" | "oss-tmp-inside-tree";
    };

/** Scan-dir setup: canonicalisation, the inside-tree guard and the scan-root
 * dir. Any failure is a staging failure. */
export const stageScanDir = (dir: string, repoRootRaw: string): ScanStage => {
  try {
    const repoRoot = fs.realpathSync(repoRootRaw);
    if (isPathWithinRoot(repoRoot, fs.realpathSync(dir))) {
      return { ok: false, code: "oss-tmp-inside-tree" };
    }
    return { ok: true, repoRoot, paths: scanPaths(dir) };
  } catch {
    return { ok: false, code: "oss-gitleaks-staging" };
  }
};

/** `staged` holds the names the file was copied to (see stageOne). */
type StageOutcome =
  { readonly staged: readonly string[] } | "skipped" | "collision";

const stagePath = (
  root: string,
  scanRoot: string,
  trackedPath: string,
  limits: StageLimits,
  index: number,
): Promise<StageOutcome> =>
  stageOne(root, scanRoot, trackedPath, limits, index).then(
    (staged) => (staged === undefined ? "skipped" : { staged }),
    (error: unknown) => {
      if (!(error instanceof StageCollisionError)) throw error;
      return "collision";
    },
  );

/** Runs `work` over `count` indexes, `width` at a time. No new
 * index starts once `pool` (the caller's signal ∪ `stop`) is aborted. The
 * first rejection aborts `stop`, so in-flight copies see it too, and is
 * returned once every started copy has settled. */
const runPool = async (
  count: number,
  stop: AbortController,
  pool: AbortSignal,
  width: number,
  work: (index: number) => Promise<void>,
): Promise<{ readonly error: unknown } | undefined> => {
  let next = 0;
  let failure: { readonly error: unknown } | undefined;
  const step = async (): Promise<void> => {
    if (pool.aborted || next >= count) return;
    const index = next++;
    try {
      await work(index);
    } catch (error) {
      failure ??= { error };
      stop.abort();
      return;
    }
    await step();
  };
  await Promise.all(Array.from({ length: Math.min(width, count) }, step));
  return failure;
};

/** Fills `stagedToTracked` (leaf name → tracked path); returns the tracked
 * paths of the copied files. */
const recordStaged = (
  paths: readonly string[],
  outcomes: readonly StageOutcome[],
  stagedToTracked: Map<string, string>,
): ReadonlySet<string> => {
  const staged = new Set<string>();
  outcomes.forEach((outcome, i) => {
    if (typeof outcome === "object") {
      for (const name of outcome.staged) {
        stagedToTracked.set(name, paths[i] ?? "");
      }
      staged.add(paths[i] ?? "");
    }
  });
  return staged;
};

/** Indexes of `paths` in two groups: the first path of each case/NFC-folded
 * staged name, and the rest (twins of an earlier path) in input order. Twins
 * would race for the same staging leaf — on a case-insensitive volume, or
 * when a rename makes `x.docx` and a tracked `x.docx.zip` share one. */
const splitTwins = (
  paths: readonly string[],
): { leaders: number[]; twins: number[] } => {
  const seen = new Set<string>();
  const split: { leaders: number[]; twins: number[] } = {
    leaders: [],
    twins: [],
  };
  paths.forEach((path, index) => {
    const key = foldKey(stagedName(path, undefined));
    (seen.has(key) ? split.twins : split.leaders).push(index);
    seen.add(key);
  });
  return split;
};

/** Copies the tracked files into scanRoot. `maxFileBytes` is the
 * read-phase cap: files at or under it are staged decoded, larger ones
 * stream raw. Returns the paths that actually staged, in input order. A
 * path whose staging leaf already exists (case/NFC-colliding tracked names
 * on a case-insensitive volume) is skipped and pushed to `collisions`: the
 * first path of such a group is copied in the pool, its twins one by one
 * afterwards in input order, so the winner never depends on the race. The
 * first failure or an abort stops the pool and the call settles only after
 * every in-flight copy has finished, so the caller can remove the scan dir
 * without a late write recreating files in it. `stagedToTracked` receives
 * staged name → tracked path of every copy (two for an archive-like name). */
export const stageTrackedGitleaksFiles = async (
  repoRoot: string,
  scanRoot: string,
  trackedPaths: ReadonlySet<string>,
  maxFileBytes: number,
  signal?: AbortSignal,
  collisions: string[] = [],
  stagedToTracked: Map<string, string> = new Map(),
): Promise<ReadonlySet<string>> => {
  const canonicalRepoRoot = fs.realpathSync(repoRoot);
  const paths = [...trackedPaths];
  const outcomes: StageOutcome[] = paths.map(() => "skipped");
  const stop = new AbortController();
  const pool = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  const limits = {
    maxFileBytes,
    signal: pool,
    caches: { sourceDirs: new Map(), targetDirs: new Map() },
  };
  const stageAt = async (index: number): Promise<void> => {
    outcomes[index] = await stagePath(
      canonicalRepoRoot,
      scanRoot,
      paths[index] ?? "",
      limits,
      index,
    );
  };
  const { leaders, twins } = splitTwins(paths);
  const failure =
    (await runPool(leaders.length, stop, pool, STAGE_CONCURRENCY, (i) =>
      stageAt(leaders[i] ?? 0),
    )) ??
    (await runPool(twins.length, stop, pool, 1, (i) => stageAt(twins[i] ?? 0)));
  // An abort — even one landing right after the last file — must stop the
  // run here, before the caller spawns the process.
  signal?.throwIfAborted();
  if (failure) throw failure.error;
  collisions.push(...paths.filter((_, i) => outcomes[i] === "collision"));
  return recordStaged(paths, outcomes, stagedToTracked);
};
