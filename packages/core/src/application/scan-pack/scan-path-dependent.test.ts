// A detector whose result depends on file names gets every path of a group of
// identical files, and the cache key of its result carries those paths.

import { expect, it } from "vitest";

import type { Finding } from "../../domain/finding.js";
import type { CacheStore } from "../cache-deferred/cache.port.js";
import type { Detector, StoredDetectorResult } from "../detector.port.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";
import type { GroupCompleted } from "../scan-stream-control/scan-types.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";

const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss", "agw"],
  maxFileBytes: 1024,
  concurrency: { files: 2, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const FIRST_CONFIG: ScanConfig = {
  ...CONFIG,
  streams: ["oss"],
  cacheEnabled: false,
};

const memoryCache = (): CacheStore => {
  const cell = createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map());
  return {
    get: (key) => cell.get().get(key),
    set: (key, result) => {
      cell.set(new Map([...cell.get(), [key, result]]));
    },
    flush: () => Promise.resolve(),
  };
};

interface RecordedDetector {
  readonly detector: Detector;
  readonly calls: () => readonly (readonly string[] | undefined)[];
  readonly push: (paths: readonly string[] | undefined) => void;
}

const recorder = (id: Detector["id"], dependsOnPaths: boolean): RecordedDetector => {
  const cell = createStateCell<readonly (readonly string[] | undefined)[]>([]);
  const push = (paths: readonly string[] | undefined): void => {
    cell.set([...cell.get(), paths]);
  };
  return {
    detector: {
      id,
      version: `${id}@test`,
      dependsOnPaths,
      scan: (input) => {
        push(input.paths);
        return Promise.resolve({ status: "ok", findings: [] });
      },
    },
    calls: () => cell.get(),
    push,
  };
};

const discoveryFor = (paths: readonly string[]): ScanDeps["discovery"] => ({
  list: () =>
    Promise.resolve(
      paths.map((path) => ({
        path,
        absPath: `/repo/${path}`,
        mode: 0o10_0644,
      })),
    ),
});

const fileSource: ScanDeps["fileSource"] = {
  read: (entry) =>
    Promise.resolve({
      ok: true,
      item: {
        path: entry.path,
        absPath: entry.absPath,
        sha256: "same",
        sizeBytes: 4,
        text: "text",
      },
    }),
};

/** Every path holds the same text. */
const depsFor = (
  paths: readonly string[],
  detectors: readonly Detector[],
  cache: CacheStore,
): ScanDeps => ({
  detectors,
  discovery: discoveryFor(paths),
  fileSource,
  cache,
  now: () => 0,
  monotonicNow: () => 0,
});

const pathDependentDetector = (calls: RecordedDetector): Detector => ({
  ...calls.detector,
  scan: (input) => {
    calls.push(input.paths);
    return Promise.resolve({
      status: "ok",
      findings:
        input.paths?.includes("zeta.json") === true
          ? [
              {
                kind: "internal-domain",
                span: { startLine: 1, endLine: 1 },
                excerpt: "example.internal",
                confidence: "high",
                detectorVersion: "oss@test",
              },
            ]
          : [],
    });
  },
});

const resumeEntriesOf = (
  events: readonly GroupCompleted[],
): ReadonlyMap<string, { readonly findings: readonly Finding[] }> =>
  new Map(
    events.flatMap((group) =>
      group.resumeKeys.map((key) => [key, { findings: group.scan.findings }] as const),
    ),
  );

it("keys the result by the paths only for a path-dependent detector", async () => {
  const byName = recorder("oss", true);
  const byText = recorder("agw", false);
  const detectors = [byName.detector, byText.detector];
  const cache = memoryCache();
  const run = (paths: readonly string[]) => runScan(CONFIG, depsFor(paths, detectors, cache));

  await run(["a.txt"]);
  await run(["a.txt"]);
  expect(byName.calls()).toEqual([["a.txt"]]);
  expect(byText.calls()).toEqual([undefined]);

  await run(["a.txt", "b.txt"]);
  expect(byName.calls()).toEqual([["a.txt"], ["a.txt", "b.txt"]]);
  expect(byText.calls()).toEqual([undefined]);

  await run(["b.txt"]);
  expect(byName.calls()).toEqual([["a.txt"], ["a.txt", "b.txt"], ["b.txt"]]);
  expect(byText.calls()).toEqual([undefined]);
});

const pathDependentResumeTest = async (): Promise<void> => {
  const calls = recorder("oss", true);
  const detector = pathDependentDetector(calls);
  const firstGroups = createStateCell<readonly GroupCompleted[]>([]);
  await runScan(FIRST_CONFIG, {
    ...depsFor(["package-lock.json"], [detector], memoryCache()),
    onGroupCompleted: (group) => {
      firstGroups.set([...firstGroups.get(), group]);
    },
  });
  const secondGroups = createStateCell<readonly GroupCompleted[]>([]);
  const second = await runScan(FIRST_CONFIG, {
    ...depsFor(["package-lock.json", "zeta.json"], [detector], memoryCache()),
    resume: { completed: resumeEntriesOf(firstGroups.get()) },
    onGroupCompleted: (group) => {
      secondGroups.set([...secondGroups.get(), group]);
    },
  });
  expect(calls.calls()).toEqual([["package-lock.json"], ["package-lock.json", "zeta.json"]]);
  expect(second.findings.map((finding) => finding.paths)).toEqual([
    ["package-lock.json", "zeta.json"],
  ]);
  expect(secondGroups.get()[0]?.resumeKeys).toHaveLength(1);
  await runScan(FIRST_CONFIG, {
    ...depsFor(["package-lock.json", "zeta.json"], [detector], memoryCache()),
    resume: { completed: resumeEntriesOf(secondGroups.get()) },
  });
  expect(calls.calls()).toHaveLength(2);
};

it(
  "re-runs a path-dependent stream when the resumed sha now has different paths",
  pathDependentResumeTest,
);
