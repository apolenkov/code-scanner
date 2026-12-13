import type { CacheStore } from "../application/cache.port.js";
import type {
  Detector,
  DetectorInput,
  DetectorResult,
  RawFindingInput,
} from "../application/detector.port.js";
import type { DiscoveredEntry } from "../application/discovery.port.js";
import type { ScanConfig, ScanDeps } from "../application/scan-orchestrator.js";
import type { FileItem } from "../domain/file-item.js";
import type { Finding } from "../domain/finding.js";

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

export const okResult = (
  findings: readonly RawFindingInput[],
): DetectorResult => ({
  status: "ok",
  findings,
});

export const detectorStub = (
  id: Detector["id"],
  behavior: (input: DetectorInput) => DetectorResult | Promise<DetectorResult>,
  scansSkipped = false,
): Detector & { calls: string[] } => {
  const calls: string[] = [];
  return {
    id,
    version: `${id}@test`,
    calls,
    scansSkipped,
    scan: async (input) => {
      calls.push(input.item.path);
      return behavior(input);
    },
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
