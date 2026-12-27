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

import type { CacheStore } from "../../application/ports/cache.port.js";
import type { StoredDetectorResult } from "../../application/ports/detector.port.js";
import {
  type CacheWarn,
  ensureCacheDir,
  fileFor,
  warnOnce,
  writeJsonAtomic,
} from "./cache-disk.js";
import { CACHE_SCHEMA_VERSION, type CacheFileEnvelope, parseEnvelope } from "./cache-envelope.js";

export type { CacheStore } from "../../application/ports/cache.port.js";
export {
  cacheKey,
  createNullCacheStore,
  DEFAULT_CACHE_DIR,
} from "../../application/ports/cache.port.js";

interface FileCacheContext {
  readonly memory: Map<string, StoredDetectorResult | null>;
  readonly dirty: Set<string>;
  readonly cacheDir: string;
  readonly notice: CacheWarn | undefined;
}

interface WriteBatchEntry {
  readonly key: string;
  readonly result: StoredDetectorResult;
}

const readFromDisk = (cacheDir: string, key: string): StoredDetectorResult | undefined => {
  try {
    return parseEnvelope(readFileSync(fileFor(cacheDir, key), "utf8"));
  } catch {
    return undefined;
  }
};

const getEntry = (
  memory: Map<string, StoredDetectorResult | null>,
  cacheDir: string,
  key: string,
): StoredDetectorResult | undefined => {
  const hit = memory.get(key);
  if (hit !== undefined) {
    return hit ?? undefined;
  }
  const result = readFromDisk(cacheDir, key);
  memory.set(key, result ?? null);
  return result;
};

const writeEntry = async (cacheDir: string, entry: WriteBatchEntry): Promise<void> => {
  const envelope: CacheFileEnvelope = {
    schemaVersion: CACHE_SCHEMA_VERSION,
    findings: entry.result.findings,
    ...(entry.result.diagnosticCodes === undefined
      ? {}
      : { diagnosticCodes: entry.result.diagnosticCodes }),
  };
  await writeJsonAtomic(fileFor(cacheDir, entry.key), envelope);
};

const snapshotBatch = (
  memory: ReadonlyMap<string, StoredDetectorResult | null>,
  batch: readonly string[],
): readonly WriteBatchEntry[] =>
  batch.flatMap((key) => {
    const result = memory.get(key);
    return result === undefined || result === null ? [] : [{ key, result }];
  });

const flushEntries = async (context: FileCacheContext): Promise<void> => {
  // Detach the batch BEFORE any await: a set() landing mid-flush is
  // not part of this flush and must stay dirty for the next one —
  // clearing afterwards would silently drop it.
  const batch = [...context.dirty];
  context.dirty.clear();
  const entries = snapshotBatch(context.memory, batch);
  try {
    await ensureCacheDir(context.cacheDir, context.notice);
    await Promise.all(entries.map((entry) => writeEntry(context.cacheDir, entry)));
  } catch (error) {
    // A failed flush retains the batch for retry — writes racing in
    // during the failure are already dirty again on their own.
    batch.forEach((key) => {
      context.dirty.add(key);
    });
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
  const memory = new Map<string, StoredDetectorResult | null>();
  const dirty = new Set<string>();
  return {
    get: (key) => getEntry(memory, cacheDir, key),
    set: (key, result) => {
      memory.set(key, result);
      dirty.add(key);
    },
    flush: () => flushEntries({ memory, dirty, cacheDir, notice }),
  };
};
