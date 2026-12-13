import type { Detector, DetectorInput, DetectorResult } from "../index.js";
import type { CacheStore } from "./cache.port.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";

export const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["agw"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 2, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

export const MAX_ITEM = 40;
export const MAX_BATCH = 100;

export type Files = ReadonlyMap<string, string>;

export const filesOf = (entries: Record<string, string>): Files =>
  new Map(Object.entries(entries));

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
  readonly batches: string[][];
  readonly singles: string[];
  maxConcurrent: () => number;
}

export const batchDetector = (
  options: {
    readonly id?: Detector["id"];
    readonly itemBytes?: number;
    readonly batchBytes?: number;
    readonly provenance?: Detector["piReviewProvenance"];
    readonly batch?: (
      inputs: readonly DetectorInput[],
    ) => Promise<readonly DetectorResult[]>;
  } = {},
): BatchProbe => {
  const batches: string[][] = [];
  const singles: string[] = [];
  const running = { now: 0, max: 0 };
  const detector: Detector = {
    id: options.id ?? "agw",
    version: `${options.id ?? "agw"}@test`,
    ...(options.provenance === undefined
      ? {}
      : { piReviewProvenance: options.provenance }),
    scan: (input) => {
      singles.push(input.item.path);
      return Promise.resolve(hasSecret(input.item.text));
    },
    batching: {
      maxItemBytes: options.itemBytes ?? MAX_ITEM,
      maxBatchBytes: options.batchBytes ?? MAX_BATCH,
      scanBatch: async (inputs) => {
        batches.push(inputs.map((i) => i.item.path));
        running.now += 1;
        running.max = Math.max(running.max, running.now);
        await new Promise((resolve) => setTimeout(resolve, 2));
        running.now -= 1;
        return (
          options.batch?.(inputs) ??
          inputs.map((input) => hasSecret(input.item.text))
        );
      },
    },
  };
  return { detector, batches, singles, maxConcurrent: () => running.max };
};

export const memoryCache = (): CacheStore & { readonly size: () => number } => {
  const store = new Map<string, never>();
  return {
    get: (key) => store.get(key),
    set: (key, value) => {
      store.set(key, value as never);
    },
    flush: () => Promise.resolve(),
    size: () => store.size,
  };
};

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
  fileSource: {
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
  },
  cache: memoryCache(),
  now: () => 0,
  monotonicNow: () => 0,
  ...extra,
});

export const small = (count: number, secretAt = -1): Files =>
  filesOf(
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        `f${String(i).padStart(3, "0")}.txt`,
        i === secretAt ? "SECRET x" : `line ${String(i)}`,
      ]),
    ),
  );
