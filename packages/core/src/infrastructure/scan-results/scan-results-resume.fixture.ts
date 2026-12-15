import type { CacheStore } from "../../application/cache-deferred/cache.port.js";
import type { DiscoveredEntry } from "../../application/cache-deferred/discovery.port.js";
import type {
  Detector,
  DetectorInput,
  DetectorResult,
  RawFindingInput,
  StoredDetectorResult,
} from "../../application/detector.port.js";
import type {
  ScanConfig,
  ScanDeps,
} from "../../application/scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../../application/scan-stream-control/state-cell.js";
import type { FileItem } from "../../domain/baseline/file-item.js";
import type { Finding } from "../../domain/finding.js";

export const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

export const entry = (path: string): DiscoveredEntry => ({
  path,
  absPath: `/repo/${path}`,
  mode: 0o10_0644,
});

export const fileItem = (path: string, text: string, sha = path): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: sha,
  sizeBytes: text.length,
  text,
});

export const rawFinding = (
  kind: Finding["kind"],
  line: number,
  version: string,
): RawFindingInput => ({
  kind,
  span: { startLine: line, endLine: line },
  excerpt: "fragment",
  confidence: "medium",
  detectorVersion: version,
});

export const okResult = (findings: readonly RawFindingInput[]): DetectorResult => ({
  status: "ok",
  findings,
});

export const detectorStub = (
  id: Detector["id"],
  behavior: (input: DetectorInput) => DetectorResult | Promise<DetectorResult>,
  scansSkipped = false,
): Detector & { readonly calls: readonly string[] } => {
  const calls = createStateCell<readonly string[]>([]);
  return {
    id,
    version: `${id}@test`,
    get calls(): readonly string[] {
      return calls.get();
    },
    scansSkipped,
    scan: async (input) => {
      calls.set([...calls.get(), input.item.path]);
      return behavior(input);
    },
  };
};

export interface Collector<T> {
  readonly add: (item: T) => void;
  readonly items: () => readonly T[];
}

export const createCollector = <T>(): Collector<T> => {
  const cell = createStateCell<readonly T[]>([]);
  return {
    add: (item) => {
      cell.set([...cell.get(), item]);
    },
    items: () => cell.get(),
  };
};

export interface Counters {
  readonly bump: (key: string) => number;
  readonly countOf: (key: string) => number;
}

export const createCounters = (): Counters => {
  const cell = createStateCell<ReadonlyMap<string, number>>(new Map());
  return {
    bump: (key) => {
      const current = cell.get();
      const next = (current.get(key) ?? 0) + 1;
      cell.set(new Map([...current, [key, next]]));
      return next;
    },
    countOf: (key) => cell.get().get(key) ?? 0,
  };
};

export interface PeakTracker {
  readonly enter: () => void;
  readonly leave: () => void;
  readonly peak: () => number;
}

export const createPeakTracker = (): PeakTracker => {
  const cell = createStateCell<{ readonly current: number; readonly peak: number }>({
    current: 0,
    peak: 0,
  });
  return {
    enter: () => {
      const state = cell.get();
      const current = state.current + 1;
      cell.set({ current, peak: Math.max(state.peak, current) });
    },
    leave: () => {
      const state = cell.get();
      cell.set({ ...state, current: state.current - 1 });
    },
    peak: () => cell.get().peak,
  };
};

export interface MemoryCacheMock {
  readonly store: CacheStore;
  readonly writes: () => readonly string[];
  readonly entries: () => ReadonlyMap<string, StoredDetectorResult>;
}

export const createMemoryCache = (): MemoryCacheMock => {
  const cell = createStateCell<{
    readonly entries: ReadonlyMap<string, StoredDetectorResult>;
    readonly writes: readonly string[];
  }>({ entries: new Map(), writes: [] });
  return {
    store: {
      get: (key) => cell.get().entries.get(key),
      set: (key, value) => {
        const state = cell.get();
        cell.set({
          entries: new Map([...state.entries, [key, value]]),
          writes: [...state.writes, key],
        });
      },
      flush: () => Promise.resolve(),
    },
    writes: () => cell.get().writes,
    entries: () => cell.get().entries,
  };
};

const nullCache: CacheStore = {
  get: () => undefined,
  set: () => undefined,
  flush: () => Promise.resolve(),
};

/** fileSource whose read returns the CURRENT text in `live` — flipping an
 * entry mid-run simulates bytes changing under the scanner. */
export const depsFor = (
  live: ReadonlyMap<string, { text: string; sha?: string }>,
  detectors: readonly Detector[],
  cache: CacheStore = nullCache,
): ScanDeps => ({
  detectors,
  discovery: {
    list: () => Promise.resolve([...live.keys()].map(entry)),
  },
  fileSource: {
    read: (e) => {
      const f = live.get(e.path);
      return Promise.resolve(
        f === undefined
          ? ({ ok: false, reason: "untracked" } as const)
          : ({
              ok: true,
              item: fileItem(e.path, f.text, f.sha ?? e.path),
            } as const),
      );
    },
  },
  cache,
  now: () => 0,
  monotonicNow: () => 0,
});

export const SERIAL: ScanConfig["concurrency"] = {
  files: 1,
  agw: 1,
  pi: 1,
  oss: 1,
};

export const resumeMap = (
  entries: readonly (readonly [string, readonly Finding[]])[],
): ReadonlyMap<string, { readonly findings: readonly Finding[] }> =>
  new Map(entries.map(([key, findings]) => [key, { findings }]));
