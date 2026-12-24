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
  createStageCaches,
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
type StageOutcome = { readonly staged: readonly string[] } | "skipped" | "collision";

interface StagePathInput {
  readonly root: string;
  readonly scanRoot: string;
  readonly trackedPath: string;
  readonly limits: StageLimits;
  readonly index: number;
}

const stagePath = (input: StagePathInput): Promise<StageOutcome> =>
  stageOne(input).then(
    (staged) => (staged === undefined ? "skipped" : { staged }),
    (error: unknown) => {
      if (!(error instanceof StageCollisionError)) throw error;
      return "collision";
    },
  );

interface PoolRunInput<T> {
  readonly indices: readonly number[];
  readonly width: number;
  readonly stop: AbortController;
  readonly pool: AbortSignal;
  readonly work: (index: number) => Promise<T>;
}

type PoolRunResult<T> =
  | {
      readonly ok: true;
      readonly results: readonly { readonly index: number; readonly value: T }[];
    }
  | { readonly ok: false; readonly error: unknown };

const abortWorker = (stop: AbortController, error: unknown): void => {
  if (!stop.signal.aborted) stop.abort(error);
};

const runWorkerStep = async <T>(
  request: PoolRunInput<T>,
  index: number,
): Promise<{ readonly index: number; readonly value: T } | undefined> => {
  try {
    return { index, value: await request.work(index) };
  } catch (error) {
    abortWorker(request.stop, error);
    return undefined;
  }
};

const poolWorker = async <T>(
  request: PoolRunInput<T>,
  start: number,
): Promise<readonly { readonly index: number; readonly value: T }[]> => {
  const collected: { readonly index: number; readonly value: T }[] = [];
  for (let position = start; position < request.indices.length; position += request.width) {
    if (request.pool.aborted) break;
    const step = await runWorkerStep(request, request.indices[position] ?? 0);
    if (step !== undefined) collected.push(step);
  }
  return collected;
};

/** Runs `work` over the given index list, `width` at a time. No new
 * index starts once `pool` (the caller's signal ∪ `stop`) is aborted. The
 * first rejection aborts `stop`, so in-flight copies see it too, and is
 * returned once every started copy has settled. */
const runPool = async <T>(request: PoolRunInput<T>): Promise<PoolRunResult<T>> => {
  const workers = Array.from({ length: Math.min(request.width, request.indices.length) }, (_, i) =>
    poolWorker(request, i),
  );
  const groups = await Promise.all(workers);
  return request.stop.signal.aborted
    ? { ok: false, error: request.stop.signal.reason }
    : { ok: true, results: groups.flat() };
};

interface StagedRecord {
  readonly staged: ReadonlySet<string>;
  readonly stagedToTracked: ReadonlyMap<string, string>;
}

/** Builds the staged tracked-path set and staged-name → tracked-path map. */
const recordStaged = (
  paths: readonly string[],
  outcomes: readonly StageOutcome[],
): StagedRecord => {
  const stagedPaths = paths.filter((_, i) => typeof outcomes[i] === "object");
  const entries = outcomes.flatMap((outcome, i) =>
    typeof outcome === "object"
      ? outcome.staged.map((name) => [name, paths[i] ?? ""] as const)
      : [],
  );
  return { staged: new Set(stagedPaths), stagedToTracked: new Map(entries) };
};

interface TwinSplit {
  readonly leaders: readonly number[];
  readonly twins: readonly number[];
}

/** Indexes of `paths` in two groups: the first path of each case/NFC-folded
 * staged name, and the rest (twins of an earlier path) in input order. Twins
 * would race for the same staging leaf — on a case-insensitive volume, or
 * when a rename makes `x.docx` and a tracked `x.docx.zip` share one. */
const splitTwins = (paths: readonly string[]): TwinSplit => {
  const keys = paths.map((path) => foldKey(stagedName(path, undefined)));
  const indices = paths.map((_, index) => index);
  const groups = Map.groupBy(indices, (index) => keys[index] ?? "");
  const leaders = [...groups.values()].flatMap((group) => {
    const [first] = group;
    return first === undefined ? [] : [first];
  });
  const leaderSet = new Set(leaders);
  const twins = indices.filter((index) => !leaderSet.has(index));
  return { leaders, twins };
};

export interface StageTrackedInput {
  readonly repoRoot: string;
  readonly scanRoot: string;
  readonly trackedPaths: ReadonlySet<string>;
  readonly maxFileBytes: number;
  readonly signal?: AbortSignal;
}

export interface StageTrackedResult extends StagedRecord {
  readonly collisions: readonly string[];
}

/** Copies the tracked files into scanRoot. `maxFileBytes` is the
 * read-phase cap: files at or under it are staged decoded, larger ones
 * stream raw. Returns the paths that actually staged, in input order and
 * the collision list. A path whose staging leaf already exists
 * (case/NFC-colliding tracked names on a case-insensitive volume) is skipped
 * and recorded in collisions: the first path of such a group is copied in
 * the pool, its twins one by one afterwards in input order, so the winner
 * never depends on the race. The first failure or an abort stops the pool
 * and the call settles only after every in-flight copy has finished, so the
 * caller can remove the scan dir without a late write recreating files in
 * it. */
interface StageContext {
  readonly canonicalRepoRoot: string;
  readonly scanRoot: string;
  readonly limits: StageLimits;
  readonly stop: AbortController;
  readonly pool: AbortSignal;
  readonly paths: readonly string[];
}

const stageWithPool = async (
  context: StageContext,
): Promise<readonly { readonly index: number; readonly value: StageOutcome }[]> => {
  const { canonicalRepoRoot, scanRoot, limits, stop, pool, paths } = context;
  const work = (index: number): Promise<StageOutcome> =>
    stagePath({
      root: canonicalRepoRoot,
      scanRoot,
      trackedPath: paths[index] ?? "",
      limits,
      index,
    });
  const { leaders, twins } = splitTwins(paths);
  const leaderRun = await runPool({
    indices: leaders,
    width: STAGE_CONCURRENCY,
    stop,
    pool,
    work,
  });
  if (!leaderRun.ok) throw leaderRun.error;
  const twinRun = await runPool({ indices: twins, width: 1, stop, pool, work });
  if (!twinRun.ok) throw twinRun.error;
  return [...leaderRun.results, ...twinRun.results];
};

const stageResultOf = (
  paths: readonly string[],
  results: readonly { readonly index: number; readonly value: StageOutcome }[],
): StageTrackedResult => {
  const byIndex = new Map(results.map(({ index, value }) => [index, value] as const));
  const outcomes = paths.map((_, i) => byIndex.get(i) ?? "skipped");
  return {
    ...recordStaged(paths, outcomes),
    collisions: paths.filter((_, i) => outcomes[i] === "collision"),
  };
};

export const stageTrackedGitleaksFiles = async ({
  repoRoot,
  scanRoot,
  trackedPaths,
  maxFileBytes,
  signal,
}: StageTrackedInput): Promise<StageTrackedResult> => {
  const canonicalRepoRoot = fs.realpathSync(repoRoot);
  const paths = [...trackedPaths];
  const stop = new AbortController();
  const pool = signal === undefined ? stop.signal : AbortSignal.any([signal, stop.signal]);
  const limits: StageLimits = {
    maxFileBytes,
    signal: pool,
    caches: createStageCaches(),
  };
  const results = await stageWithPool({
    canonicalRepoRoot,
    scanRoot,
    limits,
    stop,
    pool,
    paths,
  });
  // An abort — even one landing right after the last file — must stop the
  // run here, before the caller spawns the process.
  signal?.throwIfAborted();
  return stageResultOf(paths, results);
};
