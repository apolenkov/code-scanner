// A detector whose result depends on file names gets every path of a group of
// identical files, and the cache key of its result carries those paths.

import { expect, it } from "vitest";

import type { CacheStore } from "./cache.port.js";
import type { Detector, StoredDetectorResult } from "./detector.port.js";
import type { ScanConfig, ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";
import type { GroupCompleted } from "./scan-types.js";

const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss", "agw"],
  maxFileBytes: 1024,
  concurrency: { files: 2, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const memoryCache = (): CacheStore => {
  const stored = new Map<string, StoredDetectorResult>();
  return {
    get: (key) => stored.get(key),
    set: (key, result) => {
      stored.set(key, result);
    },
    flush: () => Promise.resolve(),
  };
};

const recorder = (
  id: Detector["id"],
  calls: (readonly string[] | undefined)[],
  dependsOnPaths: boolean,
): Detector => ({
  id,
  version: `${id}@test`,
  dependsOnPaths,
  scan: (input) => {
    calls.push(input.paths);
    return Promise.resolve({ status: "ok", findings: [] });
  },
});

/** Every path holds the same text. */
const depsFor = (
  paths: readonly string[],
  detectors: readonly Detector[],
  cache: CacheStore,
): ScanDeps => ({
  detectors,
  discovery: {
    list: () =>
      Promise.resolve(
        paths.map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
        })),
      ),
  },
  fileSource: {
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
  },
  cache,
  now: () => 0,
  monotonicNow: () => 0,
});

it("keys the result by the paths only for a path-dependent detector", async () => {
  const byName: (readonly string[] | undefined)[] = [];
  const byText: (readonly string[] | undefined)[] = [];
  const detectors = [
    recorder("oss", byName, true),
    recorder("agw", byText, false),
  ];
  const cache = memoryCache();
  const run = (paths: readonly string[]) =>
    runScan(CONFIG, depsFor(paths, detectors, cache));

  await run(["a.txt"]);
  await run(["a.txt"]);
  expect(byName).toEqual([["a.txt"]]);
  expect(byText).toEqual([undefined]);

  await run(["a.txt", "b.txt"]);
  expect(byName).toEqual([["a.txt"], ["a.txt", "b.txt"]]);
  expect(byText).toEqual([undefined]);

  await run(["b.txt"]);
  expect(byName).toEqual([["a.txt"], ["a.txt", "b.txt"], ["b.txt"]]);
  expect(byText).toEqual([undefined]);
});

it("re-runs a path-dependent stream when the resumed sha now has different paths", async () => {
  const calls: (readonly string[] | undefined)[] = [];
  const detector: Detector = {
    id: "oss",
    version: "oss@test",
    dependsOnPaths: true,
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
  };
  const firstGroups: GroupCompleted[] = [];
  const firstConfig = {
    ...CONFIG,
    streams: ["oss"] as const,
    cacheEnabled: false,
  };
  await runScan(firstConfig, {
    ...depsFor(["package-lock.json"], [detector], memoryCache()),
    onGroupCompleted: (group) => firstGroups.push(group),
  });
  const completed = new Map(
    firstGroups.flatMap((group) =>
      group.resumeKeys.map(
        (key) => [key, { findings: group.scan.findings }] as const,
      ),
    ),
  );

  const secondGroups: GroupCompleted[] = [];
  const second = await runScan(firstConfig, {
    ...depsFor(["package-lock.json", "zeta.json"], [detector], memoryCache()),
    resume: { completed },
    onGroupCompleted: (group) => secondGroups.push(group),
  });

  expect(calls).toEqual([
    ["package-lock.json"],
    ["package-lock.json", "zeta.json"],
  ]);
  expect(second.findings.map((finding) => finding.paths)).toEqual([
    ["package-lock.json", "zeta.json"],
  ]);
  expect(secondGroups[0]?.resumeKeys).toHaveLength(1);

  const updated = new Map(
    secondGroups.flatMap((group) =>
      group.resumeKeys.map(
        (key) => [key, { findings: group.scan.findings }] as const,
      ),
    ),
  );
  await runScan(firstConfig, {
    ...depsFor(["package-lock.json", "zeta.json"], [detector], memoryCache()),
    resume: { completed: updated },
  });
  expect(calls).toHaveLength(2);
});
