import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import type { CacheStore } from "../../application/cache-deferred/cache.port.js";
import type { Detector, DetectorResult, RawFindingInput } from "../../application/detector.port.js";
import type {
  GroupCompleted,
  ScanDeps,
} from "../../application/scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../../application/scan-orchestrator/scan-orchestrator.js";
import { sha256Hex } from "../../domain/sha256.js";
import { createFileCacheStore } from "../cache-disk/cache.adapter.js";
import {
  BASE_CONFIG,
  type Collector,
  createCollector,
  createCounters,
  createMemoryCache,
  depsFor,
  detectorStub,
  type MemoryCacheMock,
  okResult,
  rawFinding,
  resumeMap,
} from "./scan-results-resume.fixture.js";

interface ScanOptions {
  readonly cache?: CacheStore;
  readonly resume?: ScanDeps["resume"];
  readonly onGroupCompleted?: (group: GroupCompleted) => void;
}

const scanOss = (
  files: ReadonlyMap<string, { text: string; sha?: string }>,
  detectors: readonly Detector[],
  options: ScanOptions = {},
): ReturnType<typeof runScan> => {
  const base = depsFor(files, detectors, options.cache);
  return runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...base,
      ...(options.resume === undefined ? {} : { resume: options.resume }),
      ...(options.onGroupCompleted === undefined
        ? {}
        : { onGroupCompleted: options.onGroupCompleted }),
    },
  );
};

const resumedFrom = (events: readonly GroupCompleted[]): ReturnType<typeof resumeMap> =>
  resumeMap(
    events.flatMap((group) => group.resumeKeys.map((key) => [key, group.scan.findings] as const)),
  );

const expectInvalidFindingOutcome = (
  out: Awaited<ReturnType<typeof runScan>>,
  expectedCoverage: { readonly checked: number; readonly skipped: number; readonly errors: number },
): void => {
  expect(out.coverage.oss).toEqual(expectedCoverage);
  expect(out.diagnostics).toEqual([
    expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
  ]);
  expect(out.files[0]).toMatchObject({
    verdict: "error",
    code: "finding-invalid",
  });
};

interface InvalidSiblingSetup {
  readonly oss: ReturnType<typeof detectorStub>;
  readonly cache: MemoryCacheMock;
  readonly firstEvents: Collector<GroupCompleted>;
  readonly out: Awaited<ReturnType<typeof runScan>>;
}

const runInvalidSibling = async (patch: Record<string, unknown>): Promise<InvalidSiblingSetup> => {
  const files = new Map([["a.ts", { text: "a" }]]);
  const bad = { ...rawFinding("internal-domain", 1, "oss@test"), ...patch };
  const calls = createCounters();
  const oss = detectorStub("oss", () =>
    calls.bump("oss") === 1
      ? {
          status: "ok",
          findings: [bad, rawFinding("internal-domain", 3, "oss@test")],
        }
      : okResult([]),
  );
  const cache = createMemoryCache();
  const firstEvents = createCollector<GroupCompleted>();
  const out = await scanOss(files, [oss], {
    cache: cache.store,
    onGroupCompleted: (group) => {
      firstEvents.add(group);
    },
  });
  return { oss, cache, firstEvents, out };
};

const invalidFieldsTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "a" }]]);
  const invalid = {
    ...rawFinding("internal-domain", 1, "oss@test"),
    confidence: "ultra",
  } as unknown as RawFindingInput;
  const calls = createCounters();
  const oss = detectorStub("oss", () =>
    calls.bump("oss") === 1 ? okResult([invalid]) : okResult([]),
  );
  const cache = createMemoryCache();
  const firstEvents = createCollector<GroupCompleted>();
  const first = await scanOss(files, [oss], {
    cache: cache.store,
    onGroupCompleted: (group) => {
      firstEvents.add(group);
    },
  });
  expectInvalidFindingOutcome(first, { checked: 0, skipped: 0, errors: 1 });
  expect(firstEvents.items().flatMap((group) => group.resumeKeys)).toEqual([]);
  expect(cache.writes()).toEqual([]);
  const retry = await scanOss(files, [oss], {
    cache: cache.store,
    resume: { completed: resumedFrom(firstEvents.items()) },
  });
  expect(oss.calls).toEqual(["a.ts", "a.ts"]);
  expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
  expect(retry.files[0]).toMatchObject({ verdict: "clean" });
};

describe("untrusted finding fields", () => {
  it("all invalid detector findings are an error, not cached clean evidence", invalidFieldsTest);
});

const malformedFindingsCases: readonly (readonly [string, unknown, number])[] = [
  ["null findings container", null, 0],
  ["non-array findings container", {}, 0],
  ["null element beside a valid finding", [null, rawFinding("internal-domain", 2, "oss@test")], 1],
];

const malformedFindingsTest = async (
  _label: string,
  findings: unknown,
  expectedValid: number,
): Promise<void> => {
  const files = new Map([["a.ts", { text: "a" }]]);
  const malformed = { status: "ok", findings } as unknown as DetectorResult;
  const calls = createCounters();
  const oss = detectorStub("oss", () => (calls.bump("oss") === 1 ? malformed : okResult([])));
  const events = createCollector<GroupCompleted>();
  const out = await scanOss(files, [oss], {
    onGroupCompleted: (group) => {
      events.add(group);
    },
  });
  expectInvalidFindingOutcome(out, { checked: 0, skipped: 0, errors: 1 });
  expect(out.findings).toHaveLength(expectedValid);
  expect(events.items().flatMap((group) => group.resumeKeys)).toEqual([]);
  const retry = await scanOss(files, [oss], { resume: { completed: new Map() } });
  expect(oss.calls).toEqual(["a.ts", "a.ts"]);
  expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
  expect(retry.files[0]).toMatchObject({ verdict: "clean" });
};

describe("untrusted finding fields (part 2)", () => {
  it.each(malformedFindingsCases)(
    "turns a runtime-invalid %s into a stream error and retries it",
    malformedFindingsTest,
  );
});

const preNormalizationCacheTest = async (): Promise<void> => {
  const fileSha = sha256Hex("a");
  const files = new Map([["a.ts", { text: "a", sha: fileSha }]]);
  const detectorVersion = "oss@test";
  const previousKey = sha256Hex(JSON.stringify([fileSha, detectorVersion, BASE_CONFIG.configHash]));
  const cacheDir = mkdtempSync(join(tmpdir(), "code-scanner-cache-v1-resume-"));
  onTestFinished(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });
  writeFileSync(
    join(cacheDir, `${previousKey}.json`),
    JSON.stringify({ schemaVersion: 1, findings: [] }),
    "utf8",
  );
  const invalid = {
    ...rawFinding("internal-domain", 1, detectorVersion),
    confidence: "ultra",
  } as unknown as RawFindingInput;
  const oss = detectorStub("oss", () => okResult([invalid]));
  const out = await scanOss(files, [oss], { cache: createFileCacheStore(cacheDir) });
  expect(oss.calls).toEqual(["a.ts"]);
  expectInvalidFindingOutcome(out, { checked: 0, skipped: 0, errors: 1 });
};

describe("untrusted finding fields (part 3)", () => {
  it(
    "ignores a pre-normalization cache file and reports the fresh invalid result",
    preNormalizationCacheTest,
  );
});

const invalidSiblingCases: readonly (readonly [string, Record<string, unknown>])[] = [
  ["unknown kind", { kind: "made-up-kind" }],
  ["unknown confidence", { confidence: "ultra" }],
  ["inverted span", { span: { startLine: 9, endLine: 2 } }],
  ["zero startLine", { span: { startLine: 0, endLine: 4 } }],
  ["fractional span", { span: { startLine: 1.5, endLine: 2 } }],
  ["non-string excerpt", { excerpt: 42 }],
];

const invalidSiblingTest = async (
  _label: string,
  patch: Record<string, unknown>,
): Promise<void> => {
  const { oss, cache, firstEvents, out } = await runInvalidSibling(patch);
  expect(out.findings).toHaveLength(1);
  expectInvalidFindingOutcome(out, { checked: 0, skipped: 0, errors: 1 });
  expect(firstEvents.items().flatMap((group) => group.resumeKeys)).toEqual([]);
  expect(firstEvents.items()[0]?.scan.findings).toHaveLength(1);
  expect(cache.writes()).toEqual([]);
  const files = new Map([["a.ts", { text: "a" }]]);
  const retry = await scanOss(files, [oss], {
    cache: cache.store,
    resume: { completed: resumedFrom(firstEvents.items()) },
  });
  expect(oss.calls).toEqual(["a.ts", "a.ts"]);
  expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
  expect(retry.files[0]).toMatchObject({ verdict: "clean" });
};

describe("untrusted finding fields (part 4)", () => {
  it.each(invalidSiblingCases)(
    "a raw finding with %s is dropped with a finding-invalid diagnostic",
    invalidSiblingTest,
  );
});

const hostileVersionTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "a" }]]);
  const hostile = `v1\ninjected ${"x".repeat(500)}`;
  const oss = detectorStub("oss", () =>
    okResult([{ ...rawFinding("internal-domain", 1, hostile) }]),
  );
  const out = await scanOss(files, [oss]);
  expect(out.findings[0]?.detectorVersion).toBe("unknown");
};

describe("untrusted finding fields (part 5)", () => {
  it("a hostile detectorVersion collapses to a safe 'unknown'", hostileVersionTest);
});
