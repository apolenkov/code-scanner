// C3 behaviours (audit plan doc-124 §C3): detector-result validation,
// locale-independent ordering, content re-read before paid calls,
// fail-fast dispatch, stream dedupe, stored-result resume semantics,
// Pi-only usage, safe skip reasons, text-free persistence events,
// accurate done/pending and cache-flush error handling.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { CacheStore } from "../application/cache.port.js";
import type {
  Detector,
  DetectorInput,
  DetectorResult,
  RawFindingInput,
  StoredDetectorResult,
} from "../application/detector.port.js";
import type { DiscoveredEntry } from "../application/discovery.port.js";
import type { FileItemResult } from "../application/file-source.port.js";
import { normalizeFinding } from "../application/fusion.service.js";
import type {
  GroupCompleted,
  ScanConfig,
  ScanDeps,
} from "../application/scan-orchestrator.js";
import { runScan } from "../application/scan-orchestrator.js";
import type { FileItem } from "../domain/file-item.js";
import type { Finding, PiReviewProvenance } from "../domain/finding.js";
import type { DetectorId } from "../domain/finding-kind.js";
import { sha256Hex } from "../domain/sha256.js";
import { createFileCacheStore } from "./cache.adapter.js";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const entry = (path: string): DiscoveredEntry => ({
  path,
  absPath: `/repo/${path}`,
  mode: 0o10_0644,
});

const fileItem = (path: string, text: string, sha = path): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: sha,
  sizeBytes: text.length,
  text,
});

const rawFinding = (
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

const finding = (
  path: string,
  kind: "person-name" | "internal-domain",
  line: number,
  detector: DetectorId,
): Finding =>
  normalizeFinding(rawFinding(kind, line, "t@1"), {
    path,
    detector,
    reveal: false,
  });

const okResult = (findings: readonly RawFindingInput[]): DetectorResult => ({
  status: "ok",
  findings,
});

const detectorStub = (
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
const depsFor = (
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

const SERIAL: ScanConfig["concurrency"] = { files: 1, agw: 1, pi: 1, oss: 1 };

const resumeMap = (
  entries: readonly (readonly [string, readonly Finding[]])[],
): ReadonlyMap<string, { readonly findings: readonly Finding[] }> =>
  new Map(entries.map(([key, findings]) => [key, { findings }]));

describe("stored detector results", () => {
  it("a persisted key with findings restores them — the file is flagged, not clean", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
    ]);
    const stored = finding("a.ts", "internal-domain", 2, "oss");
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: {
          completed: resumeMap([["a.ts|oss", [stored]]]),
        },
      },
    );
    // The stored key is proof of a finished stream — the detector is not
    // called for a.ts and its stored findings land in the report.
    expect(oss.calls).toEqual(["b.ts"]);
    const a = out.files.find((f) => f.path === "a.ts");
    expect(a?.verdict).toBe("flagged");
    expect(a?.findingIds).toEqual(
      out.findings.filter((f) => f.paths.includes("a.ts")).map((f) => f.id),
    );
    expect(out.findings.map((f) => f.paths)).toEqual([["a.ts"], ["b.ts"]]);
  });

  it("a stored empty findings array is confirmed-clean evidence — no detector call", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: { completed: resumeMap([["a.ts|oss", []]]) },
      },
    );
    expect(oss.calls).toEqual([]);
    expect(out.files[0]).toMatchObject({ verdict: "clean" });
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
  });

  it("a missing stored result is not clean evidence — the detector re-runs", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: { completed: new Map() },
      },
    );
    expect(oss.calls).toEqual(["a.ts"]);
    expect(out.files[0]?.verdict).toBe("flagged");
  });

  it("rechecks path-only groups even if a path-keyed resume entry was supplied", async () => {
    const base = depsFor(new Map([["large.bin", { text: "" }]]), []);
    const oss = detectorStub("oss", () => okResult([]), true);
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...base,
        detectors: [oss],
        fileSource: {
          read: (): Promise<FileItemResult> =>
            Promise.resolve({ ok: false, reason: "size" }),
        },
        resume: {
          completed: resumeMap([["path:large.bin|oss", []]]),
        },
      },
    );

    expect(oss.calls).toEqual(["large.bin"]);
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
  });
});

describe("active-group re-read", () => {
  it("detectors never see changed bytes: sha mismatch → error, no calls", async () => {
    const live = new Map([["a.ts", { text: "v1", sha: "sha-1" }]]);
    const seen: string[] = [];
    const oss = detectorStub("oss", (input) => {
      seen.push(input.item.text);
      return okResult([]);
    });
    const deps = depsFor(live, [oss]);
    const reads: string[] = [];
    const wrapped: ScanDeps = {
      ...deps,
      fileSource: {
        read: (e, o) => {
          // After pass 1 hashed a.ts as sha-1, the bytes drifted.
          if (reads.length > 0) live.set("a.ts", { text: "v2", sha: "sha-2" });
          reads.push(e.path);
          return deps.fileSource.read(e, o);
        },
      },
    };
    const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, wrapped);

    expect(oss.calls).toEqual([]);
    expect(seen).toEqual([]);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "file-changed",
    });
    expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
  });

  it("checks every duplicate path before sending the shared content to a detector", async () => {
    const live = new Map([
      ["a.ts", { text: "same", sha: "same-sha" }],
      ["b.ts", { text: "same", sha: "same-sha" }],
    ]);
    const base = depsFor(live, []);
    const reads = new Map<string, number>();
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...base,
        detectors: [oss],
        fileSource: {
          read: async (e, o) => {
            const count = (reads.get(e.path) ?? 0) + 1;
            reads.set(e.path, count);
            if (e.path === "b.ts" && count === 2) {
              return {
                ok: true,
                item: fileItem("b.ts", "changed", "changed-sha"),
              };
            }
            return base.fileSource.read(e, o);
          },
        },
      },
    );

    expect(oss.calls).toEqual([]);
    expect(
      out.files.map((file) => ({
        path: file.path,
        verdict: file.verdict,
        code: file.verdict === "error" ? file.code : undefined,
      })),
    ).toEqual([
      { path: "a.ts", verdict: "error", code: "file-changed" },
      { path: "b.ts", verdict: "error", code: "file-changed" },
    ]);
  });

  it("bounds active-group re-reads by concurrency.files", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
    ]);
    const base = depsFor(files, []);
    const reads = new Map<string, number>();
    let activeSecondPassReads = 0;
    let maxSecondPassReads = 0;
    const oss = detectorStub("oss", () => okResult([]));

    await runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { ...SERIAL, files: 1, oss: 4 },
      },
      {
        ...base,
        detectors: [oss],
        fileSource: {
          read: async (e, o) => {
            const count = (reads.get(e.path) ?? 0) + 1;
            reads.set(e.path, count);
            if (count === 1) return base.fileSource.read(e, o);
            activeSecondPassReads += 1;
            maxSecondPassReads = Math.max(
              maxSecondPassReads,
              activeSecondPassReads,
            );
            await new Promise((resolve) => setTimeout(resolve, 1));
            const result = await base.fileSource.read(e, o);
            activeSecondPassReads -= 1;
            return result;
          },
        },
      },
    );

    expect(maxSecondPassReads).toBe(1);
  });

  it("records an abort-triggered in-flight failure as pending skip; request timeout stays an error", async () => {
    const controller = new AbortController();
    const completed: GroupCompleted[] = [];
    const aborting = detectorStub("oss", () => {
      controller.abort();
      return Promise.reject(new Error("aborted"));
    });
    const aborted = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(new Map([["a.ts", { text: "a" }]]), [aborting]),
        signal: controller.signal,
        onGroupCompleted: (group) => completed.push(group),
      },
    );

    expect(aborted.status).toBe("stopped-manual");
    expect(aborted.files).toEqual([
      {
        path: "a.ts",
        verdict: "skipped",
        reason: "detector-skip",
        findingIds: [],
      },
    ]);
    expect(aborted.coverage.oss).toEqual({ checked: 0, skipped: 1, errors: 0 });
    expect(aborted.progress).toMatchObject({ done: 0, total: 1, pending: 1 });
    expect(completed).toHaveLength(1);
    expect(completed[0]?.resumeKeys).toEqual([]);

    const timedOut = detectorStub("oss", () => ({
      status: "error",
      code: "oss-timeout",
    }));
    const timedOutRun = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(new Map([["a.ts", { text: "a" }]]), [timedOut]),
    );
    expect(timedOutRun.files[0]).toMatchObject({
      verdict: "error",
      code: "detector-error",
    });
    expect(timedOutRun.coverage.oss).toEqual({
      checked: 0,
      skipped: 0,
      errors: 1,
    });
  });

  it("a failed re-read is an error verdict, never a detector call", async () => {
    const deps = depsFor(new Map([["a.ts", { text: "x" }]]), []);
    let n = 0;
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...deps,
        detectors: [oss],
        fileSource: {
          read: (e, o): Promise<FileItemResult> => {
            n += 1;
            return n === 1
              ? deps.fileSource.read(e, o)
              : Promise.resolve({
                  ok: false,
                  error: { code: "file-read-failed", message: "denied" },
                });
          },
        },
      },
    );
    expect(oss.calls).toEqual([]);
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "file-read-failed",
    });
  });

  it("detectors receive the re-read item, not the pass-1 snapshot", async () => {
    const live = new Map([["a.ts", { text: "v1", sha: "sha-1" }]]);
    const seenTexts: string[] = [];
    const deps = depsFor(live, []);
    const oss = detectorStub("oss", (input) => {
      seenTexts.push(input.item.text);
      return okResult([]);
    });
    let passOneDone = false;
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...deps,
        detectors: [oss],
        fileSource: {
          read: (e, o) => {
            if (passOneDone) {
              // Same sha as pass 1 — the file "grew" inside a stable hash
              // is impossible; use an equal-content rewrite (identical sha)
              // so the bytes sent are the re-read bytes.
              return Promise.resolve({
                ok: true,
                item: fileItem("a.ts", "v1-reread", "sha-1"),
              });
            }
            passOneDone = true;
            return deps.fileSource.read(e, o);
          },
        },
      },
    );
    expect(seenTexts).toEqual(["v1-reread"]);
  });
});

describe("deterministic ordering", () => {
  it("canonical path uses UTF-16 code-unit order — 'Z.ts' beats 'a.ts'", async () => {
    const files = new Map([
      ["a.ts", { text: "same", sha: "dupsha" }],
      ["Z.ts", { text: "same", sha: "dupsha" }],
    ]);
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed[0]?.scan.group.canonical.path).toBe("Z.ts");
    expect(completed[0]?.paths).toEqual(["Z.ts", "a.ts"]);
  });

  it("a permuted discovery order yields identical verdict order and finding ids", async () => {
    const entries = ["Z.ts", "a.ts", "m.ts"];
    const mkDeps = (order: readonly string[], d: Detector): ScanDeps => ({
      ...depsFor(new Map(order.map((p) => [p, { text: "x" }])), [d]),
      discovery: {
        list: () => Promise.resolve(order.map(entry)),
      },
    });
    const one = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      mkDeps(
        entries,
        detectorStub("oss", () =>
          okResult([rawFinding("internal-domain", 1, "oss@test")]),
        ),
      ),
    );
    const two = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      mkDeps(
        [...entries].reverse(),
        detectorStub("oss", () =>
          okResult([rawFinding("internal-domain", 1, "oss@test")]),
        ),
      ),
    );
    expect(one.files).toEqual(two.files);
    expect(one.findings).toEqual(two.findings);
    expect(one.files.map((f) => f.path)).toEqual(["Z.ts", "a.ts", "m.ts"]);
  });
});

describe("stream dedupe", () => {
  it("streams ['pi','pi'] calls pi once and counts coverage once", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const pi = detectorStub("pi", () =>
      okResult([rawFinding("internal-domain", 1, "pi@test")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi", "pi"] },
      depsFor(files, [pi, { ...pi }]),
    );
    expect(pi.calls).toEqual(["a.ts"]);
    expect(out.coverage.pi).toEqual({ checked: 1, skipped: 0, errors: 0 });
    expect(out.usage.piCalls).toBe(1);
    expect(out.findings).toHaveLength(1);
  });
});

describe("Pi-only usage accounting", () => {
  it("usage reported by non-pi streams never lands in piTokens", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () => ({
      status: "ok",
      findings: [],
      usage: { input: 500, output: 50 },
    }));
    const agw = detectorStub("agw", () => ({
      status: "error",
      code: "agw-deadline",
      usage: { input: 7, output: 2 },
    }));
    const pi = detectorStub("pi", () => ({
      status: "ok",
      findings: [],
      usage: { input: 10, output: 5 },
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw", "pi"] },
      depsFor(files, [oss, agw, pi]),
    );
    expect(out.usage).toEqual({
      piTokens: { input: 10, output: 5 },
      piCalls: 1,
      piAttempts: 1,
    });
  });

  it("a cached or resumed pi stream adds no pi call", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const pi = detectorStub("pi", () => ({
      status: "ok",
      findings: [],
      usage: { input: 10, output: 5 },
    }));
    const pinnedPi = {
      ...pi,
      piReviewProvenance: {
        providerId: "gateway",
        modelId: "model-a",
        modelRevision: "release-42",
        routeFingerprint: "route-42",
        detectorVersion: pi.version,
        contractVersion: "pi-review-v1",
      } satisfies PiReviewProvenance,
    };
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...depsFor(files, [pinnedPi]),
        resume: { completed: resumeMap([["a.ts|pi", []]]) },
      },
    );
    expect(pi.calls).toEqual([]);
    expect(out.usage).toEqual({
      piTokens: { input: 0, output: 0 },
      piCalls: 0,
      piAttempts: 0,
    });
  });
});

describe("Pi results without an immutable model revision", () => {
  it("re-runs despite same-fingerprint resume and cache entries", async () => {
    const files = new Map([["a.ts", { text: "a", sha: "same-sha" }]]);
    const provenance: PiReviewProvenance = {
      providerId: "gateway",
      modelId: "model-a",
      modelRevision: "unknown",
      routeFingerprint: "route-v1",
      detectorVersion: "pi@test",
      contractVersion: "pi-review-v1",
    };
    const pi = {
      ...detectorStub("pi", () =>
        okResult([rawFinding("corporate-sensitive", 1, "pi@test")]),
      ),
      piReviewProvenance: provenance,
    };
    const get = vi.fn(() => ({ findings: [] }));
    const set = vi.fn();
    const cache: CacheStore = {
      get,
      set,
      flush: () => Promise.resolve(),
    };
    const resumedEvents: GroupCompleted[] = [];

    await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...depsFor(files, [pi], cache),
        resume: { completed: resumeMap([["a.ts|pi", []]]) },
        onGroupCompleted: (group) => resumedEvents.push(group),
      },
    );
    await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      depsFor(files, [pi], cache),
    );

    expect(pi.calls).toEqual(["a.ts", "a.ts"]);
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(resumedEvents).toHaveLength(1);
    expect(resumedEvents[0]?.resumeKeys).toEqual([]);
  });
});

describe("safe skipped reasons", () => {
  it("an allowlisted detector skip reason is preserved as a diagnostic", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      depsFor(files, [pi]),
    );
    expect(out.diagnostics).toEqual([
      expect.objectContaining({
        code: "pi-file-too-large",
        path: "a.ts",
        detector: "pi",
      }),
    ]);
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
  });

  it("an arbitrary skip reason collapses to the generic diagnostic code", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const leak = "AKIAIOSFODNN7EXAMPLE";
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: `refused because ${leak}`,
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      depsFor(files, [pi]),
    );
    expect(out.diagnostics).toEqual([
      expect.objectContaining({ code: "detector-diagnostic" }),
    ]);
    expect(JSON.stringify(out)).not.toContain(leak);
  });
});

describe("untrusted finding fields", () => {
  it("all invalid detector findings are an error, not cached clean evidence", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const invalid = {
      ...rawFinding("internal-domain", 1, "oss@test"),
      confidence: "ultra",
    } as unknown as RawFindingInput;
    let calls = 0;
    const oss = detectorStub("oss", () => {
      calls += 1;
      return calls === 1 ? okResult([invalid]) : okResult([]);
    });
    const entries = new Map<string, StoredDetectorResult>();
    const writes: string[] = [];
    const cache: CacheStore = {
      get: (key) => entries.get(key),
      set: (key, value) => {
        writes.push(key);
        entries.set(key, value);
      },
      flush: () => Promise.resolve(),
    };
    const firstEvents: GroupCompleted[] = [];
    const first = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss], cache),
        onGroupCompleted: (group) => firstEvents.push(group),
      },
    );

    expect(first.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
    expect(first.diagnostics).toEqual([
      expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
    ]);
    expect(first.files[0]).toMatchObject({
      verdict: "error",
      code: "finding-invalid",
    });
    expect(firstEvents.flatMap((group) => group.resumeKeys)).toEqual([]);
    expect(writes).toEqual([]);

    const retry = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss], cache),
        resume: {
          completed: new Map(
            firstEvents.flatMap((group) =>
              group.resumeKeys.map(
                (key) => [key, { findings: group.scan.findings }] as const,
              ),
            ),
          ),
        },
      },
    );

    expect(oss.calls).toEqual(["a.ts", "a.ts"]);
    expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
    expect(retry.files[0]).toMatchObject({ verdict: "clean" });
  });

  it.each([
    ["null findings container", null, 0],
    ["non-array findings container", {}, 0],
    [
      "null element beside a valid finding",
      [null, rawFinding("internal-domain", 2, "oss@test")],
      1,
    ],
  ])(
    "turns a runtime-invalid %s into a stream error and retries it",
    async (_label, findings, expectedValid) => {
      const files = new Map([["a.ts", { text: "a" }]]);
      const malformed = { status: "ok", findings } as unknown as DetectorResult;
      let calls = 0;
      const oss = detectorStub("oss", () => {
        calls += 1;
        return calls === 1 ? malformed : okResult([]);
      });
      const events: GroupCompleted[] = [];
      const out = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss]),
          onGroupCompleted: (group) => events.push(group),
        },
      );

      expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
      expect(out.diagnostics).toEqual([
        expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
      ]);
      expect(out.findings).toHaveLength(expectedValid);
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code: "finding-invalid",
      });
      expect(events.flatMap((group) => group.resumeKeys)).toEqual([]);

      const retry = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss]),
          resume: { completed: new Map() },
        },
      );
      expect(oss.calls).toEqual(["a.ts", "a.ts"]);
      expect(retry.coverage.oss).toEqual({ checked: 1, skipped: 0, errors: 0 });
      expect(retry.files[0]).toMatchObject({ verdict: "clean" });
    },
  );

  it("ignores a pre-normalization cache file and reports the fresh invalid result", async () => {
    const fileSha = sha256Hex("a");
    const files = new Map([["a.ts", { text: "a", sha: fileSha }]]);
    const detectorVersion = "oss@test";
    const previousKey = sha256Hex(
      JSON.stringify([fileSha, detectorVersion, BASE_CONFIG.configHash]),
    );
    const cacheDir = mkdtempSync(
      join(tmpdir(), "code-scanner-cache-v1-resume-"),
    );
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

    try {
      const out = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], createFileCacheStore(cacheDir)),
        },
      );

      expect(oss.calls).toEqual(["a.ts"]);
      expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code: "finding-invalid",
      });
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it.each([
    ["unknown kind", { kind: "made-up-kind" }],
    ["unknown confidence", { confidence: "ultra" }],
    ["inverted span", { span: { startLine: 9, endLine: 2 } }],
    ["zero startLine", { span: { startLine: 0, endLine: 4 } }],
    ["fractional span", { span: { startLine: 1.5, endLine: 2 } }],
    ["non-string excerpt", { excerpt: 42 }],
  ])(
    "a raw finding with %s is dropped with a finding-invalid diagnostic",
    async (_label, patch) => {
      const files = new Map([["a.ts", { text: "a" }]]);
      const bad = { ...rawFinding("internal-domain", 1, "oss@test"), ...patch };
      let calls = 0;
      const oss = detectorStub("oss", () => {
        calls += 1;
        return calls === 1
          ? {
              status: "ok",
              findings: [
                bad as RawFindingInput,
                rawFinding("internal-domain", 3, "oss@test"),
              ],
            }
          : okResult([]);
      });
      const entries = new Map<string, StoredDetectorResult>();
      const writes: string[] = [];
      const cache: CacheStore = {
        get: (key) => entries.get(key),
        set: (key, value) => {
          writes.push(key);
          entries.set(key, value);
        },
        flush: () => Promise.resolve(),
      };
      const firstEvents: GroupCompleted[] = [];
      const out = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], cache),
          onGroupCompleted: (group) => firstEvents.push(group),
        },
      );
      // A valid sibling survives to fusion/history, but the invalid sibling
      // makes this detector response incomplete and uncacheable.
      expect(out.findings).toHaveLength(1);
      expect(out.diagnostics).toEqual([
        expect.objectContaining({ code: "finding-invalid", path: "a.ts" }),
      ]);
      expect(out.coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code: "finding-invalid",
      });
      expect(firstEvents.flatMap((group) => group.resumeKeys)).toEqual([]);
      expect(firstEvents[0]?.scan.findings).toHaveLength(1);
      expect(writes).toEqual([]);

      const retry = await runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], cache),
          resume: {
            completed: new Map(
              firstEvents.flatMap((group) =>
                group.resumeKeys.map(
                  (key) => [key, { findings: group.scan.findings }] as const,
                ),
              ),
            ),
          },
        },
      );
      expect(oss.calls).toEqual(["a.ts", "a.ts"]);
      expect(retry.coverage.oss).toEqual({
        checked: 1,
        skipped: 0,
        errors: 0,
      });
      expect(retry.files[0]).toMatchObject({ verdict: "clean" });
    },
  );

  it("a hostile detectorVersion collapses to a safe 'unknown'", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const hostile = `v1\ninjected ${"x".repeat(500)}`;
    const oss = detectorStub("oss", () =>
      okResult([{ ...rawFinding("internal-domain", 1, hostile) }]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss]),
    );
    expect(out.findings[0]?.detectorVersion).toBe("unknown");
  });
});

describe("fail-fast dispatch", () => {
  it("an internal failure stops new issuance, aborts active work and rethrows the first error", async () => {
    const order: string[] = [];
    // a's detector call hangs until its signal aborts; b's re-read throws
    // an internal port error while a is in flight — deterministic, since
    // the throw is bound to the path, not to interleaving. c/d are never
    // admitted — `oss.calls` staying ["a.ts"] proves no new work issued.
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          const path = input.item.path;
          input.signal.addEventListener("abort", () => {
            order.push(`settled:${path}`);
            resolve({ status: "error", code: "oss-aborted" });
          });
        }),
    );
    const internalError = new Error("disk exploded");
    const base = depsFor(
      new Map(
        ["a.ts", "b.ts", "c.ts", "d.ts"].map(
          (p) => [p, { text: p }] as [string, { text: string }],
        ),
      ),
      [oss],
    );
    const reads = new Map<string, number>();
    const deps: ScanDeps = {
      ...base,
      fileSource: {
        read: (e, o) => {
          const n = (reads.get(e.path) ?? 0) + 1;
          reads.set(e.path, n);
          if (e.path === "b.ts" && n === 2) {
            return Promise.reject(internalError);
          }
          return base.fileSource.read(e, o);
        },
      },
    };
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: SERIAL,
      },
      deps,
    );
    const observed = running.then(
      () => "resolved" as const,
      (error: unknown) => {
        order.push("rejected");
        return error;
      },
    );
    const failure = await observed;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(failure).toBe(internalError);
    expect(order).toEqual(["settled:a.ts", "rejected"]);
    expect(oss.calls).toEqual(["a.ts"]);
  });

  it("returns the chronologically first error, not the queue-order first", async () => {
    // a.ts precedes b.ts in group order, but a's re-read failure lands
    // strictly after b's — Promise.allSettled reports a first (queue
    // order), while the fail-fast latch must surface the actual first failure.
    const errorB = new Error("b failed first");
    const errorA = new Error("a failed later");
    let releaseA: () => void = () => undefined;
    const gateA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const base = depsFor(
      new Map(
        ["a.ts", "b.ts"].map(
          (p) => [p, { text: p }] as [string, { text: string }],
        ),
      ),
      [detectorStub("oss", () => okResult([]))],
    );
    const reads = new Map<string, number>();
    const deps: ScanDeps = {
      ...base,
      fileSource: {
        read: async (e, o) => {
          const n = (reads.get(e.path) ?? 0) + 1;
          reads.set(e.path, n);
          if (n === 2 && e.path === "a.ts") {
            // a's re-read error lands only after b's has propagated.
            await gateA;
            throw errorA;
          }
          if (n === 2 && e.path === "b.ts") {
            releaseA();
            throw errorB;
          }
          return base.fileSource.read(e, o);
        },
      },
    };
    await expect(
      runScan(
        {
          ...BASE_CONFIG,
          streams: ["oss"],
          concurrency: { ...SERIAL, files: 2 },
        },
        deps,
      ),
    ).rejects.toBe(errorB);
  });
});

describe("cache flush errors", () => {
  it("a failing final flush rejects the run with a safe code", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const oss = detectorStub("oss", () => okResult([]));
    const cache: CacheStore = {
      get: () => undefined,
      set: () => undefined,
      flush: () => Promise.reject(new Error("EACCES denied")),
    };
    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        depsFor(files, [oss], cache),
      ),
    ).rejects.toThrow("cache-flush-failed");
  });

  it("a primary failure wins over a flush failure; the flush still ran", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const sinkError = new Error("history write failed");
    const flushSpy = vi.fn(() => Promise.reject(new Error("disk full")));
    const oss = detectorStub("oss", () => okResult([]));
    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...depsFor(files, [oss], {
            get: () => undefined,
            set: () => undefined,
            flush: flushSpy,
          }),
          onGroupCompleted: () => {
            throw sinkError;
          },
        },
      ),
    ).rejects.toBe(sinkError);
    expect(flushSpy).toHaveBeenCalled();
  });
});

describe("text-free persistence events", () => {
  it("the completed-group event carries no file text anywhere", async () => {
    const secret = "VERY_SECRET_FILE_CONTENT_42";
    const files = new Map([["a.ts", { text: secret }]]);
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed).toHaveLength(1);
    const first = completed[0];
    if (first === undefined) {
      throw new Error("expected one completed group");
    }
    expect(JSON.stringify(completed)).not.toContain(secret);
    // The event's group view carries the fingerprint, never the bytes.
    expect(first.scan.group.canonical).not.toHaveProperty("text");
    expect(first.scan.group.members[0]).not.toHaveProperty("text");
  });
});

describe("aborted groups stay pending", () => {
  it("records admitted-but-cancelled groups as skipped; undispatched groups stay absent", async () => {
    const controller = new AbortController();
    const completed: GroupCompleted[] = [];
    const oss = detectorStub("oss", () => {
      controller.abort();
      return okResult([]);
    });
    const files = new Map(
      ["a.ts", "b.ts", "c.ts"].map((p) => [p, { text: p }]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
      {
        ...depsFor(files, [oss]),
        signal: controller.signal,
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    // a checked → done; b was admitted before stop and is an explicit skip;
    // c was never dispatched and remains only in the pending count.
    expect(out.status).toBe("stopped-manual");
    expect(out.progress).toMatchObject({ done: 1, total: 3, pending: 2 });
    expect(out.files.map((f) => [f.path, f.verdict])).toEqual([
      ["a.ts", "clean"],
      ["b.ts", "skipped"],
    ]);
    expect(completed.map((g) => g.paths[0])).toEqual(["a.ts", "b.ts"]);
    expect(completed[1]?.resumeKeys).toEqual([]);
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 1, errors: 0 });
  });
});
