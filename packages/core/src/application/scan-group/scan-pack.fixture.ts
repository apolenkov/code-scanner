import type { Detector, DetectorInput, DetectorResult } from "../../index.js";
import type { CacheStore } from "../ports/cache.port.js";
import type { StoredDetectorResult } from "../ports/detector.port.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { createStateCell } from "../shared/state-cell.js";

const FILE_NUMBER_WIDTH = 3;

export const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["agw"],
  maxFileBytes: 1_048_576,
  concurrency: { files: 4, agw: 2, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

export const MAX_ITEM = 40;
export const MAX_BATCH = 100;

export type Files = ReadonlyMap<string, string>;

export const filesOf = (entries: Record<string, string>): Files => new Map(Object.entries(entries));

export const hasSecret = (text: string): DetectorResult => ({
  status: "ok",
  findings: text.includes("SECRET")
    ? [
        {
          kind: "person-name",
          span: { startLine: 1, endLine: 1 },
          excerpt: "SECRET",
          confidence: "medium",
          detectorVersion: "agw@test",
        },
      ]
    : [],
});

export interface BatchProbe {
  readonly detector: Detector;
  readonly batches: readonly (readonly string[])[];
  readonly singles: readonly string[];
  readonly maxConcurrent: () => number;
}

interface ProbeState {
  readonly batches: readonly (readonly string[])[];
  readonly singles: readonly string[];
  readonly current: number;
  readonly max: number;
}

const recordSingle = (cell: ReturnType<typeof createStateCell<ProbeState>>, path: string): void => {
  const state = cell.get();
  cell.set({ ...state, singles: [...state.singles, path] });
};

const beginBatch = (
  cell: ReturnType<typeof createStateCell<ProbeState>>,
  paths: readonly string[],
): void => {
  const state = cell.get();
  const current = state.current + 1;
  cell.set({
    ...state,
    batches: [...state.batches, paths],
    current,
    max: Math.max(state.max, current),
  });
};

const endBatch = (cell: ReturnType<typeof createStateCell<ProbeState>>): void => {
  const state = cell.get();
  cell.set({ ...state, current: state.current - 1 });
};

export interface BatchDetectorOptions {
  readonly id?: Detector["id"];
  readonly itemBytes?: number;
  readonly batchBytes?: number;
  readonly maxMembers?: number;
  readonly provenance?: Detector["piReviewProvenance"];
  readonly batch?: (inputs: readonly DetectorInput[]) => Promise<readonly DetectorResult[]>;
}

const probeDetector = (
  options: BatchDetectorOptions,
  cell: ReturnType<typeof createStateCell<ProbeState>>,
): Detector => ({
  id: options.id ?? "agw",
  version: `${options.id ?? "agw"}@test`,
  ...(options.provenance === undefined ? {} : { piReviewProvenance: options.provenance }),
  scan: (input) => {
    recordSingle(cell, input.item.path);
    return Promise.resolve(hasSecret(input.item.text));
  },
  batching: {
    maxItemBytes: options.itemBytes ?? MAX_ITEM,
    maxBatchBytes: options.batchBytes ?? MAX_BATCH,
    ...(options.maxMembers === undefined ? {} : { maxMembers: options.maxMembers }),
    scanBatch: async (inputs) => {
      beginBatch(
        cell,
        inputs.map((i) => i.item.path),
      );
      await new Promise((resolve) => setTimeout(resolve, 2));
      endBatch(cell);
      return options.batch?.(inputs) ?? inputs.map((input) => hasSecret(input.item.text));
    },
  },
});

export const batchDetector = (options: BatchDetectorOptions = {}): BatchProbe => {
  const cell = createStateCell<ProbeState>({ batches: [], singles: [], current: 0, max: 0 });
  return {
    detector: probeDetector(options, cell),
    get batches(): readonly (readonly string[])[] {
      return cell.get().batches;
    },
    get singles(): readonly string[] {
      return cell.get().singles;
    },
    maxConcurrent: () => cell.get().max,
  };
};

export const memoryCache = (
  entries: readonly (readonly [string, StoredDetectorResult])[] = [],
): CacheStore & { readonly size: () => number } => {
  const cell = createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map(entries));
  return {
    get: (key) => cell.get().get(key),
    set: (key, value) => {
      cell.set(new Map([...cell.get(), [key, value]]));
    },
    flush: () => Promise.resolve(),
    size: () => cell.get().size,
  };
};

const fileSourceFor = (files: Files): ScanDeps["fileSource"] => ({
  read: (entry) => {
    const text = files.get(entry.path);
    if (text === undefined) {
      return Promise.resolve({ ok: false, reason: "untracked" } as const);
    }
    return Promise.resolve({
      ok: true,
      item: {
        path: entry.path,
        absPath: entry.absPath,
        // distinct content per file → distinct dedupe groups
        sha256: `sha-${entry.path}-${text}`,
        sizeBytes: Buffer.byteLength(text),
        text,
      },
    } as const);
  },
});

export const depsFor = (
  files: Files,
  detector: Detector,
  extra: Partial<ScanDeps> = {},
): ScanDeps => ({
  detectors: [detector],
  discovery: {
    list: () =>
      Promise.resolve(
        [...files.keys()].map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
        })),
      ),
  },
  fileSource: fileSourceFor(files),
  cache: memoryCache(),
  now: () => 0,
  monotonicNow: () => 0,
  ...extra,
});

export type ResumeMapCell = ReturnType<
  typeof createStateCell<ReadonlyMap<string, { findings: never[] }>>
>;

export const addResumeKeys = (cell: ResumeMapCell, keys: readonly string[]): void => {
  const additions = keys.map((key): readonly [string, { findings: never[] }] => [
    key,
    { findings: [] },
  ]);
  cell.set(new Map([...cell.get(), ...additions]));
};

export const small = (count: number, secretAt = -1): Files =>
  filesOf(
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `f${String(i).padStart(FILE_NUMBER_WIDTH, "0")}.txt`,
        i === secretAt ? "SECRET x" : `line ${String(i)}`,
      ]),
    ),
  );
