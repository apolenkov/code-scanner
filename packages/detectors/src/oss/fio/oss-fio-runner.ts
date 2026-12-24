// The FIO side of the oss detector: roster precompile plus the lazy
// Tinypool. `workerCount:0` scans in-process (tests/debug) and never
// touches the pool; close() terminates the workers at the end of a run.
import type { FioOutcome } from "../oss-detector/oss-findings.js";
import { lazyOf } from "../oss-detector/oss-lazy.js";
import type { FioPool, FioPoolData } from "./fio-pool.js";
import { createFioPool, defaultWorkerCount } from "./fio-pool.js";
import { FIO_PATTERNS, FIO_STOPLIST, rosterKeysOf, scanTextForNames } from "./fio-rules.js";

export const DEFAULT_FIO_TASK_TIMEOUT_MS = 30_000;

export interface FioRunnerOptions {
  /** FIO worker-pool size (default min(cores-1,4)); 0 → in-process. */
  readonly workerCount?: number;
  /** FIO roster (--names-file): raw "Surname Name Patronymic" lines. */
  readonly roster?: readonly string[];
  /** Per-task FIO deadline in ms (default DEFAULT_FIO_TASK_TIMEOUT_MS);
   * 0 disables the per-task deadline. */
  readonly fioTaskTimeoutMs?: number;
  /** Test seam: pool factory — worker termination/respawn is Tinypool's. */
  readonly createPool?: (size: number, data: FioPoolData) => FioPool;
}

export interface FioRunner {
  readonly scan: (text: string, signal: AbortSignal) => Promise<FioOutcome>;
  readonly close: () => Promise<void>;
}

interface PoolScanRequest {
  readonly pool: () => Promise<FioPool>;
  readonly taskTimeoutMs: number;
  readonly text: string;
  readonly signal: AbortSignal;
}

/** One pooled FIO task under a per-file deadline on top of the run
 * signal: a hung regex worker is terminated and the task rejects — the
 * pool respawns the worker and the file surfaces a bounded diagnostic
 * instead of stalling. */
const scanViaPool = ({
  pool,
  taskTimeoutMs,
  text,
  signal,
}: PoolScanRequest): Promise<FioOutcome> => {
  const taskSignal =
    taskTimeoutMs <= 0 ? signal : AbortSignal.any([signal, AbortSignal.timeout(taskTimeoutMs)]);
  return pool().then((current) =>
    current.scan(text, taskSignal).then(
      (matches): FioOutcome => ({ ok: true, matches }),
      (): FioOutcome => ({
        ok: false,
        // The composed signal has two sources; a task-only abort is the
        // deadline (timeout), anything else is a worker fault. A parent
        // abort is classified by the caller — it can also surface via
        // the memoized gitleaks promise.
        failure: taskSignal.aborted ? "timeout" : "worker",
      }),
    ),
  );
};

const inProcessScan = (text: string, rosterKeys: ReadonlySet<string>): Promise<FioOutcome> =>
  Promise.resolve({
    ok: true,
    matches: scanTextForNames(text, { rosterKeys }),
  });

const poolDataOf = (rosterKeys: ReadonlySet<string>): FioPoolData => ({
  patterns: FIO_PATTERNS,
  stoplist: FIO_STOPLIST,
  rosterKeys: [...rosterKeys],
});

export const createFioRunner = (options: FioRunnerOptions): FioRunner => {
  const workerCount = options.workerCount ?? defaultWorkerCount();
  const rosterKeys = new Set((options.roster ?? []).flatMap((entry) => rosterKeysOf(entry)));
  const poolData = poolDataOf(rosterKeys);
  const taskTimeoutMs = options.fioTaskTimeoutMs ?? DEFAULT_FIO_TASK_TIMEOUT_MS;
  const makePool = options.createPool ?? createFioPool;
  const pool = lazyOf<FioPool>();
  const build = (): Promise<FioPool> =>
    Promise.resolve(makePool(Math.max(1, workerCount), poolData));
  return {
    scan: (text, signal) =>
      workerCount === 0
        ? inProcessScan(text, rosterKeys)
        : scanViaPool({ pool: () => pool.get(build), taskTimeoutMs, text, signal }),
    close: async () => {
      if (workerCount === 0 || !pool.isStarted()) return;
      const started = await pool.get(build).catch(() => undefined);
      if (started !== undefined) {
        await started.close();
      }
    },
  };
};
