// worker_threads pool for the FIO regex (spec scan-orchestration: regex
// worker limit default min(cores-1,4); spec detector-oss-rules: work in
// worker_threads without blocking the event loop). Backed by Tinypool —
// a maintained pool handles the task queue, worker respawn and teardown;
// this module keeps only the domain-facing contract. The worker is the
// self-contained fio.worker.ts; data goes through workerData at creation
// (once, not per task).

import { availableParallelism } from "node:os";

import Tinypool from "tinypool";

import type { FioMatch, RegexSpec } from "./fio-rules.js";

const DEFAULT_MAX_WORKERS = 4;
const RESERVED_CORES = 1;

/** Default pool size: min(cores-1, 4) — spec "Concurrency". */
export const defaultWorkerCount = (): number =>
  Math.max(
    1,
    Math.min(availableParallelism() - RESERVED_CORES, DEFAULT_MAX_WORKERS),
  );

export interface FioPoolData {
  readonly patterns: readonly RegexSpec[];
  readonly stoplist: readonly string[];
  readonly rosterKeys: readonly string[];
}

export interface FioPool {
  /** Enqueue a text scan; resolves to the worker's matches. An abort
   * signal cancels a queued task and terminates a running one (Tinypool
   * removes the worker and rejects with AbortError). */
  readonly scan: (
    text: string,
    signal?: AbortSignal,
  ) => Promise<readonly FioMatch[]>;
  readonly close: () => Promise<void>;
}

/**
 * Fixed-size pool. Tinypool enqueues every run() task across minThreads
 * workers; one task per worker at a time (CPU-bound regex — no
 * per-worker concurrency). A crashed worker is respawned by the pool.
 */
/** `scan` is promise-typed: invoking run() through a resolved promise turns
 * a synchronous throw into a rejection instead of escaping the contract. */
const runOne = (
  pool: Tinypool,
  text: string,
  signal?: AbortSignal,
): Promise<readonly FioMatch[]> =>
  Promise.resolve().then(
    () =>
      pool.run({ text }, { signal: signal ?? null }) as Promise<
        readonly FioMatch[]
      >,
  );

export const createFioPool = (size: number, data: FioPoolData): FioPool => {
  // Tinypool needs a finite integer: NaN/Infinity/1.5 would otherwise pass
  // straight into the worker count.
  const threads = Number.isFinite(size) ? Math.max(1, Math.floor(size)) : 1;
  const pool = new Tinypool({
    // Source mode (vitest) loads ./fio.worker.ts; the built CLI loads the
    // compiled ./fio.worker.js — mirror the importer's own extension.
    filename: new URL(
      `./fio.worker${import.meta.url.endsWith(".ts") ? ".ts" : ".js"}`,
      import.meta.url,
    ).href,
    minThreads: threads,
    maxThreads: threads,
    workerData: data,
    concurrentTasksPerWorker: 1,
  });
  // Tinypool respawns workers on demand, so destroy() alone does not
  // close the pool to new tasks — the flag keeps the lifecycle contract.
  // eslint-disable-next-line no-restricted-syntax -- pool shutdown flag; mutation justified by the lifecycle
  let closed = false;
  return {
    scan: (text, signal) =>
      closed
        ? Promise.reject(new Error("fio pool is closed"))
        : runOne(pool, text, signal),
    close: async () => {
      closed = true;
      await pool.destroy();
    },
  };
};
