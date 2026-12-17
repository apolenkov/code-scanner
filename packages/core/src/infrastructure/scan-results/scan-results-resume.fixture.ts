import type { CacheStore } from "../../application/cache-deferred/cache.port.js";
import type { DiscoveredEntry } from "../../application/cache-deferred/discovery.port.js";
import type { RawFindingInput, StoredDetectorResult } from "../../application/detector.port.js";
import {
  BASE_CONFIG as ORCH_BASE_CONFIG,
  entry as orchEntry,
  rawFinding as orchRawFinding,
} from "../../application/scan-orchestrator/scan-orchestrator.fixture.js";
import type { ScanConfig } from "../../application/scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../../application/scan-stream-control/state-cell.js";
import type { Finding } from "../../domain/finding.js";

export type {
  Collector,
  PeakTracker,
} from "../../application/scan-orchestrator/scan-orchestrator.fixture.js";
export {
  createCollector,
  createPeakTracker,
  depsFor,
  detectorStub,
  fileItem,
  okResult,
  SERIAL,
} from "../../application/scan-orchestrator/scan-orchestrator.fixture.js";

export const BASE_CONFIG: ScanConfig = {
  ...ORCH_BASE_CONFIG,
  streams: ["oss"],
};

export const entry = (path: string): DiscoveredEntry => orchEntry(path);

export const rawFinding = (kind: Finding["kind"], line: number, version: string): RawFindingInput =>
  orchRawFinding(kind, line, version, "fragment");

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

export const resumeMap = (
  entries: readonly (readonly [string, readonly Finding[]])[],
): ReadonlyMap<string, { readonly findings: readonly Finding[] }> =>
  new Map(entries.map(([key, findings]) => [key, { findings }]));
