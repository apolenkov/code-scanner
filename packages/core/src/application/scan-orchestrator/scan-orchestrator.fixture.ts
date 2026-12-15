import type { FileItem } from "../../domain/baseline/file-item.js";
import type {
  Detector,
  DetectorInput,
  DetectorResult,
  Finding,
  RawFindingInput,
} from "../../index.js";
import type { CacheStore } from "../cache-deferred/cache.port.js";
import type { DiscoveredEntry } from "../cache-deferred/discovery.port.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";

export const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss", "agw", "pi"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

export const entry = (path: string, mode = 0o10_0644): DiscoveredEntry => ({
  path,
  absPath: `/repo/${path}`,
  mode,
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
  excerpt: "secret",
  confidence: "medium",
  detectorVersion: version,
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
    scansSkipped,
    get calls(): readonly string[] {
      return calls.get();
    },
    scan: async (input) => {
      calls.set([...calls.get(), input.item.path]);
      return behavior(input);
    },
  };
};

export const okResult = (findings: readonly RawFindingInput[]): DetectorResult => ({
  status: "ok",
  findings,
});

export const depsFor = (
  files: ReadonlyMap<string, { text: string; sha?: string }>,
  detectors: readonly Detector[],
  cache?: CacheStore,
): ScanDeps => ({
  detectors,
  discovery: {
    list: () => Promise.resolve([...files.keys()].map((p) => entry(p))),
  },
  fileSource: {
    read: (e) => {
      const f = files.get(e.path);
      if (f === undefined) return Promise.resolve({ ok: false, reason: "untracked" } as const);
      if (e.mode === 0o12_0000) return Promise.resolve({ ok: false, reason: "symlink" } as const);
      return Promise.resolve({
        ok: true,
        item: fileItem(e.path, f.text, f.sha ?? e.path),
      } as const);
    },
  },
  cache: cache ?? {
    get: () => undefined,
    set: () => undefined,
    flush: () => Promise.resolve(),
  },
  now: () => 0,
  monotonicNow: () => 0,
});

// Progress / stop / deadline / resume (spec dashboard-history-progress: "live
// progress and stop", "resume"). Serial concurrency keeps the group
// admission window small (2 × Σ enabled stream limits) so a stop leaves
// groups unprocessed instead of admitting every group at once.
export const SERIAL: ScanConfig["concurrency"] = {
  files: 1,
  agw: 1,
  pi: 1,
  oss: 1,
};

export const sixFiles = (): Map<string, { text: string }> =>
  new Map(
    ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"].map(
      (p) => [p, { text: p }] as [string, { text: string }],
    ),
  );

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
