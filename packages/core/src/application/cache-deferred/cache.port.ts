// Incremental-cache port (spec scan-orchestration-cache: "incremental cache",
// design D6). The store holds NORMALIZED findings — the excerpt is
// masked at normalization.
//
// SECURITY CONTRACT: a `--reveal` run MUST bypass the store entirely —
// a read would return masked excerpts (losing reveal), and a write
// would put plaintext on disk and poison subsequent masked runs.
// Structural guarantee: under reveal the orchestrator substitutes
// {@link createNullCacheStore} for the file implementation.

import { sha256Hex } from "../../domain/sha256.js";
import type { Detector, StoredDetectorResult } from "../detector.port.js";

/** Fallback label in the merge tier; the composition root re-anchors the
 * default to `<data-dir>/cache` (outside the scanned repo — a committed
 * cache dir must never feed findings back). */
export const DEFAULT_CACHE_DIR = ".code-scanner-cache";

/** Cache key: content/config plus the finding-normalization contract epoch.
 * A path-dependent detector adds the group's paths as a fifth element. */
export const cacheKey = (
  ...args: readonly [
    sha256: string,
    detectorVersion: string,
    configHash: string,
    paths?: readonly string[],
  ]
): string => {
  const [sha256, detectorVersion, configHash, paths] = args;
  const parts = ["code-scanner/finding-normalization/v2", sha256, detectorVersion, configHash];
  return sha256Hex(JSON.stringify(paths === undefined ? parts : [...parts, paths]));
};

/** Key for a detector result on a group: paths join the key only when the
 * detector declares that its result depends on them. */
export const cacheKeyFor = (
  ...args: readonly [
    sha256: string,
    detector: Pick<Detector, "version" | "dependsOnPaths">,
    configHash: string,
    paths: readonly string[],
  ]
): string => {
  const [sha256, detector, configHash, paths] = args;
  return cacheKey(
    sha256,
    detector.version,
    configHash,
    detector.dependsOnPaths === true ? paths : undefined,
  );
};

/**
 * Stored-result store keyed by the cache key. get is synchronous (miss →
 * readFileSync; keys touched by a run are memoized). set buffers until
 * flush — disk writes go in one batch.
 */
export interface CacheStore {
  get(key: string): StoredDetectorResult | undefined;
  set(key: string, result: StoredDetectorResult): void;
  flush(): Promise<void>;
}

/** No-op store: substituted under `--reveal` and `--no-cache` — a
 * structural guarantee that neither read nor write can happen
 * (spec: reveal-bypass). */
export const createNullCacheStore = (): CacheStore => ({
  get: () => undefined,
  set: () => undefined,
  flush: () => Promise.resolve(),
});
