// Incremental findings cache (spec scan-orchestration-cache: "incremental
// cache", design D6). Key = digest(content sha256 + detectorVersion +
// stream-config hash) — the orchestrator computes configHash, cacheKey
// only assembles the components deterministically (JSON serialization
// channel, as in stableFindingId: pairs cannot collide on one input).
//
// SECURITY CONTRACT: the store holds NORMALIZED findings — the excerpt is
// already masked at normalization in the default mode (fusion.service +
// masking.service). A `--reveal` run MUST bypass this store entirely: a
// read would return masked excerpts (losing reveal), and a write would
// put plaintext secrets on disk and poison later masked runs. Bypass is
// the orchestrator's duty; this adapter knows nothing about reveal.
//
// On disk: <cacheDir>/<key>.json, mode 0600 (findings stay sensitive even
// masked), writes are atomic via tmp+rename — a killed run leaves no torn
// JSON (spec: the run is resumable). A .gitignore "*" is written into
// cacheDir: the directory must never be committed even if it lives inside
// the scanned repo (it is not in the tracked set until committed — the
// gitignore closes exactly that risk). Concurrent runs: last-writer-wins
// per key, torn reads excluded by rename. No eviction; directory cleanup
// is manual. v1/v2/v3 envelopes are deliberately treated as misses in v4.

import { readFileSync } from "node:fs";

import type { CacheStore } from "../../application/cache-deferred/cache.port.js";
import type { StoredDetectorResult } from "../../application/detector.port.js";
import {
  createStateCell,
  type StateCell,
} from "../../application/scan-stream-control/state-cell.js";
import {
  type CacheWarn,
  ensureCacheDir,
  fileFor,
  warnOnce,
  writeJsonAtomic,
} from "./cache-disk.js";
import { CACHE_SCHEMA_VERSION, type CacheFileEnvelope, parseEnvelope } from "./cache-envelope.js";

export type { CacheStore } from "../../application/cache-deferred/cache.port.js";
export {
  cacheKey,
  createNullCacheStore,
  DEFAULT_CACHE_DIR,
} from "../../application/cache-deferred/cache.port.js";

interface FileCacheState {
  readonly memory: ReadonlyMap<string, StoredDetectorResult | null>;
  readonly dirty: ReadonlySet<string>;
}

const initialState = (): FileCacheState => ({ memory: new Map(), dirty: new Set() });

const readFromDisk = (cacheDir: string, key: string): StoredDetectorResult | undefined => {
  try {
    return parseEnvelope(readFileSync(fileFor(cacheDir, key), "utf8"));
  } catch {
    return undefined;
  }
};

const getEntry = (
  cell: StateCell<FileCacheState>,
  cacheDir: string,
  key: string,
): StoredDetectorResult | undefined => {
  const state = cell.get();
  const hit = state.memory.get(key);
  if (hit !== undefined) {
    return hit ?? undefined;
  }
  const result = readFromDisk(cacheDir, key);
  cell.set({
    ...state,
    memory: new Map([...state.memory, [key, result ?? null]]),
  });
  return result;
};

const setEntry = (
  cell: StateCell<FileCacheState>,
  key: string,
  result: StoredDetectorResult,
): void => {
  const state = cell.get();
  cell.set({
    memory: new Map([...state.memory, [key, result]]),
    dirty: new Set([...state.dirty, key]),
  });
};

const writeEntry = async (
  memory: ReadonlyMap<string, StoredDetectorResult | null>,
  cacheDir: string,
  key: string,
): Promise<void> => {
  const result = memory.get(key);
  if (result === undefined || result === null) {
    return;
  }
  const envelope: CacheFileEnvelope = {
    schemaVersion: CACHE_SCHEMA_VERSION,
    findings: result.findings,
  };
  await writeJsonAtomic(fileFor(cacheDir, key), envelope);
};

interface FlushContext {
  readonly cell: StateCell<FileCacheState>;
  readonly cacheDir: string;
  readonly notice: CacheWarn | undefined;
}

const flushEntries = async (context: FlushContext): Promise<void> => {
  // Detach the batch BEFORE any await: a set() landing mid-flush is
  // not part of this flush and must stay dirty for the next one —
  // clearing afterwards would silently drop it.
  const state = context.cell.get();
  const batch = [...state.dirty];
  context.cell.set({ ...state, dirty: new Set() });
  try {
    await ensureCacheDir(context.cacheDir, context.notice);
    await Promise.all(batch.map((key) => writeEntry(state.memory, context.cacheDir, key)));
  } catch (error) {
    // A failed flush retains the batch for retry — writes racing in
    // during the failure are already dirty again on their own.
    const current = context.cell.get();
    context.cell.set({ ...current, dirty: new Set([...current.dirty, ...batch]) });
    throw error;
  }
};

/**
 * File-based CacheStore under cacheDir. Trust of the content: the
 * directory is a local artifact of the scanner itself but the envelope
 * is still untrusted input — the schema version, the allowlisted key
 * sets and finding vocabularies are all checked; broken, foreign or rider-carrying JSON reads as a miss.
 */
export const createFileCacheStore = (cacheDir: string, warn?: CacheWarn): CacheStore => {
  const notice = warnOnce(warn);
  // null — a known miss: no repeated disk read on every get.
  const cell = createStateCell<FileCacheState>(initialState());
  const context: FlushContext = { cell, cacheDir, notice };
  return {
    get: (key) => getEntry(cell, cacheDir, key),
    set: (key, result) => {
      setEntry(cell, key, result);
    },
    flush: () => flushEntries(context),
  };
};
