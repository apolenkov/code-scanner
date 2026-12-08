import { describe, expect, it, vi } from "vitest";

import type {
  Detector,
  DetectorInput,
  DetectorResult,
  FileVerdict,
  Finding,
  RawFindingInput,
  StoredDetectorResult,
} from "../index.js";
import { normalizeFinding } from "../index.js";
import type { CacheStore } from "./cache.port.js";
import type { DiscoveredEntry } from "./discovery.port.js";
import type { ReadFileItemOptions } from "./file-source.port.js";
import { fuseFindings } from "./fusion.service.js";
import type {
  GroupCompleted,
  ScanConfig,
  ScanDeps,
  ScanProgress,
} from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss", "agw", "pi"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const entry = (path: string, mode = 0o10_0644) => ({
  path,
  absPath: `/repo/${path}`,
  mode,
});

const fileItem = (path: string, text: string, sha = path) => ({
  path,
  absPath: `/repo/${path}`,
  sha256: sha,
  sizeBytes: text.length,
  text,
});

// Cache fixtures are normalized Findings; detector stubs emit raw.
const finding = (
  path: string,
  kind: "person-name" | "internal-domain",
  line: number,
  detector: Detector["id"],
): Finding =>
  normalizeFinding(rawFinding(kind, line, "t@1"), {
    path,
    detector,
    reveal: false,
  });

const rawFinding = (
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

const detectorStub = (
  id: Detector["id"],
  behavior: (input: DetectorInput) => DetectorResult | Promise<DetectorResult>,
  scansSkipped = false,
): Detector & { calls: string[] } => {
  const calls: string[] = [];
  return {
    id,
    version: `${id}@test`,
    scansSkipped,
    calls,
    scan: async (input) => {
      calls.push(input.item.path);
      return behavior(input);
    },
  };
};

const okResult = (findings: readonly RawFindingInput[]): DetectorResult => ({
  status: "ok",
  findings,
});

const depsFor = (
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
      if (f === undefined)
        return Promise.resolve({ ok: false, reason: "untracked" } as const);
      if (e.mode === 0o12_0000)
        return Promise.resolve({ ok: false, reason: "symlink" } as const);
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

describe("runScan", () => {
  it("passes the configured target root to each file read", async () => {
    const base = depsFor(new Map([["a.ts", { text: "safe" }]]), [
      detectorStub("oss", () => okResult([])),
    ]);
    const readOptions: unknown[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...base,
        fileSource: {
          ...base.fileSource,
          read: (discovered, options) => {
            readOptions.push(options);
            return base.fileSource.read(discovered, options);
          },
        },
      },
    );
    // Pass 1 hashes the file; the group re-reads it before any detector
    // call, so changed bytes are never sent (same options both times).
    expect(readOptions).toEqual([
      {
        maxFileBytes: BASE_CONFIG.maxFileBytes,
        rootDir: BASE_CONFIG.targetDir,
      },
      {
        maxFileBytes: BASE_CONFIG.maxFileBytes,
        rootDir: BASE_CONFIG.targetDir,
      },
    ]);
  });

  it("finishes every first-phase stream before ordered Pi calls", async () => {
    const files = new Map([
      ["b.ts", { text: "b" }],
      ["a.ts", { text: "a" }],
      ["c.ts", { text: "c" }],
    ]);
    const calls: string[] = [];
    const agw = detectorStub("agw", ({ item }) => {
      calls.push(`agw:${item.path}`);
      return okResult([]);
    });
    const pi = detectorStub("pi", ({ item }) => {
      calls.push(`pi:${item.path}`);
      return okResult([]);
    });
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["agw", "pi"] },
      depsFor(files, [agw, pi]),
    );

    const firstPiCall = calls.findIndex((call) => call.startsWith("pi:"));
    expect(firstPiCall).toBe(files.size);
    expect(calls.slice(firstPiCall)).toEqual(["pi:a.ts", "pi:b.ts", "pi:c.ts"]);
    expect(out.files.map(({ piSelectionReason }) => piSelectionReason)).toEqual(
      ["full-mode", "full-mode", "full-mode"],
    );
  });

  it("captures the sorted file manifest before reading and hashes before dispatch", async () => {
    const files = new Map([
      ["b.ts", { text: "b", sha: "sha-b" }],
      ["a.ts", { text: "a", sha: "sha-a" }],
    ]);
    const events: string[] = [];
    const oss = detectorStub("oss", () => {
      events.push("detector");
      return okResult([]);
    });
    const base = depsFor(files, [oss]);
    const deps: ScanDeps = {
      ...base,
      fileSource: {
        ...base.fileSource,
        read: async (discovered, options) => {
          events.push(`read:${discovered.path}`);
          return base.fileSource.read(discovered, options);
        },
      },
      onDiscoveredEntries: (entries) => {
        events.push("manifest");
        expect(entries.map(({ path }) => path)).toEqual(["a.ts", "b.ts"]);
        expect(
          entries.every((entry) => entry.absPath.startsWith("/repo/")),
        ).toBe(true);
      },
      onReadPhaseHashes: (entries) => {
        events.push("hashes");
        expect(entries).toEqual([
          { path: "a.ts", sha256: "sha-a" },
          { path: "b.ts", sha256: "sha-b" },
        ]);
      },
    };

    await runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps);

    // Pass 1 reads all files before the hash snapshot; each group then
    // re-reads its file right before the detector call (interleaved).
    expect(events.slice(0, 4)).toEqual([
      "manifest",
      "read:a.ts",
      "read:b.ts",
      "hashes",
    ]);
    expect([...events.slice(4)].sort()).toEqual([
      "detector",
      "detector",
      "read:a.ts",
      "read:b.ts",
    ]);
  });

  it("records the manifest and read hashes when stop prevents detector dispatch", async () => {
    const files = new Map([["a.ts", { text: "a", sha: "sha-a" }]]);
    const controller = new AbortController();
    controller.abort();
    const discovered: string[] = [];
    const hashes: string[] = [];
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        signal: controller.signal,
        onDiscoveredEntries: (entries) => {
          discovered.push(...entries.map(({ path }) => path));
        },
        onReadPhaseHashes: (entries) => {
          hashes.push(...entries.map(({ sha256 }) => sha256));
        },
      },
    );

    expect(discovered).toEqual(["a.ts"]);
    expect(hashes).toEqual(["sha-a"]);
    expect(oss.calls).toEqual([]);
    expect(out.status).toBe("stopped-manual");
    expect(out.progress.pending).toBe(1);
  });

  it("emits both snapshots for an empty discovery result", async () => {
    const snapshots: unknown[] = [];
    const oss = detectorStub("oss", () => okResult([]));
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(new Map(), [oss]),
        onDiscoveredEntries: (entries) => snapshots.push(entries),
        onReadPhaseHashes: (entries) => snapshots.push(entries),
      },
    );
    expect(snapshots).toEqual([[], []]);
  });

  it("omits path-only pseudo-groups from the content-hash snapshot", async () => {
    const hashes: { readonly path: string; readonly sha256: string }[] = [];
    const base = depsFor(new Map([["binary.bin", { text: "binary" }]]), [
      detectorStub("oss", () => okResult([])),
    ]);
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...base,
        fileSource: {
          ...base.fileSource,
          read: () => Promise.resolve({ ok: false, reason: "binary" }),
        },
        onReadPhaseHashes: (entries) => hashes.push(...entries),
      },
    );
    expect(hashes).toEqual([]);
  });

  it("aborts before dispatch when either manifest snapshot sink throws", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const error = new Error("snapshot failed");
    const oss = detectorStub("oss", () => okResult([]));
    const base = depsFor(files, [oss]);
    const read = vi.fn(
      (discovered: DiscoveredEntry, options: ReadFileItemOptions) =>
        base.fileSource.read(discovered, options),
    );
    const deps = {
      ...base,
      fileSource: { ...base.fileSource, read },
    };

    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...deps,
          onDiscoveredEntries: () => {
            throw error;
          },
        },
      ),
    ).rejects.toBe(error);
    expect(read).not.toHaveBeenCalled();
    expect(oss.calls).toEqual([]);

    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["oss"] },
        {
          ...deps,
          onReadPhaseHashes: () => {
            throw error;
          },
        },
      ),
    ).rejects.toBe(error);
    expect(oss.calls).toEqual([]);
  });

  it("fuses findings and sorts verdicts by path", async () => {
    const files = new Map([
      ["b.ts", { text: "b" }],
      ["a.ts", { text: "a" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss]),
    );
    expect(out.files.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
    expect(out.files.every((f) => f.verdict === "flagged")).toBe(true);
    expect(out.findings).toHaveLength(2);
    expect(out.coverage.oss).toEqual({
      checked: 2,
      skipped: 0,
      errors: 0,
    });
  });

  it("a detector error on a file → verdict error, the run continues", async () => {
    const files = new Map([
      ["bad.ts", { text: "x" }],
      ["good.ts", { text: "y" }],
    ]);
    const oss = detectorStub("oss", (input) =>
      input.item.path === "bad.ts"
        ? { status: "error", code: "oss-boom" }
        : okResult([]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss]),
    );
    const bad = out.files.find((f) => f.path === "bad.ts");
    const good = out.files.find((f) => f.path === "good.ts");
    expect(bad?.verdict).toBe("error");
    expect(bad).toMatchObject({ code: "detector-error" });
    expect(good?.verdict).toBe("clean");
    expect(out.coverage.oss.errors).toBe(1);
  });

  it("dedupe: equal sha256 scans once, paths attributed to all", async () => {
    const files = new Map([
      ["a/x.ts", { text: "same", sha: "dupsha" }],
      ["b/y.ts", { text: "same", sha: "dupsha" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss]),
    );
    expect(oss.calls).toHaveLength(1);
    const f = out.findings[0];
    expect([...(f?.paths ?? [])].sort((a, b) => a.localeCompare(b))).toEqual([
      "a/x.ts",
      "b/y.ts",
    ]);
    expect(out.files.every((v) => v.verdict === "flagged")).toBe(true);
    // Coverage counts files, not dedupe groups: one scan covered both paths.
    expect(out.coverage.oss).toEqual({ checked: 2, skipped: 0, errors: 0 });
  });

  it("cache-hit: detector not called, findings re-attributed to the current group", async () => {
    const files = new Map([["a.ts", { text: "t", sha: "sha-a" }]]);
    const cachedFinding = finding("old.ts", "internal-domain", 3, "oss");
    const setSpy = vi.fn();
    const cache: CacheStore = {
      get: () => ({ findings: [cachedFinding] }),
      set: setSpy,
      flush: () => Promise.resolve(),
    };
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss], cache),
    );
    expect(oss.calls).toHaveLength(0);
    expect(setSpy).not.toHaveBeenCalled();
    // id and paths are recomputed for the current group (a.ts, not old.ts).
    expect(out.findings[0]?.paths).toEqual(["a.ts"]);
    expect(out.findings[0]?.id).toBe(
      finding("a.ts", "internal-domain", 3, "oss").id,
    );
  });

  it("rechecks an empty OSS cache entry after its detector version changes", async () => {
    const files = new Map([
      ["a.ts", { text: "same content", sha: "same-content-sha" }],
    ]);
    const values = new Map<string, StoredDetectorResult>();
    const cache: CacheStore = {
      get: (key) => values.get(key),
      set: (key, result) => values.set(key, result),
      flush: () => Promise.resolve(),
    };
    const previous = {
      ...detectorStub("oss", () => okResult([])),
      version: "oss@0.1.0",
    };
    const first = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [previous], cache),
    );
    expect(first.findings).toEqual([]);
    expect([...values.values()]).toEqual([{ findings: [] }]);

    const current = {
      ...detectorStub("oss", () =>
        okResult([rawFinding("internal-domain", 1, "oss@0.1.1")]),
      ),
      version: "oss@0.1.1",
    };
    const second = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [current], cache),
    );

    expect(current.calls).toEqual(["a.ts"]);
    expect(second.findings.map((entry) => entry.kind)).toEqual([
      "internal-domain",
    ]);
    expect(values.size).toBe(2);
  });

  it("a normal run writes to the cache; reveal substitutes the null store internally", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const getSpy = vi.fn(() => undefined);
    const setSpy = vi.fn();
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const cache: CacheStore = {
      get: getSpy,
      set: setSpy,
      flush: () => Promise.resolve(),
    };
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss], cache),
    );
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledTimes(1);

    // reveal=true MUST bypass the store — the orchestrator resolves it
    // internally; a mis-wired composer cannot poison the cache.
    getSpy.mockClear();
    setSpy.mockClear();
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], reveal: true },
      depsFor(files, [oss], cache),
    );
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    // cacheEnabled=false → same structural bypass.
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], cacheEnabled: false },
      depsFor(files, [oss], cache),
    );
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("masks excerpts at the configured width and never replays another width from the cache", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const raw: RawFindingInput = {
      ...rawFinding("internal-domain", 1, "oss@test"),
      excerpt: "super-secret-token-value",
    };
    const oss = detectorStub("oss", () => okResult([raw]));
    // The cache key carries the config hash, as in the real composition.
    const stored = new Map<string, StoredDetectorResult>();
    const cache: CacheStore = {
      get: (key) => stored.get(key),
      set: (key, result) => {
        stored.set(key, result);
      },
      flush: () => Promise.resolve(),
    };
    const excerptAt = async (
      configHash: string,
      maskEdge?: 0 | 1 | 2,
    ): Promise<string | undefined> => {
      const outcome = await runScan(
        {
          ...BASE_CONFIG,
          streams: ["oss"],
          configHash,
          ...(maskEdge === undefined ? {} : { maskEdge }),
        },
        depsFor(files, [oss], cache),
      );
      return outcome.findings[0]?.excerpt;
    };

    expect(await excerptAt("h-default")).toBe("su…ue [24]");
    expect(await excerptAt("h-zero", 0)).toBe("… [24]");
    expect(await excerptAt("h-one", 1)).toBe("s…e [24]");
    // Each width computed its own result: the detector ran for each hash.
    expect(oss.calls).toHaveLength(3);
    // A repeat of every width replays its own cached excerpt, not another's.
    expect(await excerptAt("h-default")).toBe("su…ue [24]");
    expect(await excerptAt("h-zero", 0)).toBe("… [24]");
    expect(await excerptAt("h-one", 1)).toBe("s…e [24]");
    expect(oss.calls).toHaveLength(3);
    // Nothing in the stored rows carries the plaintext value.
    expect(JSON.stringify([...stored.values()])).not.toContain("secret-token");
  });

  it("skipped files are marked with a reason and streams never see them", async () => {
    const files = new Map([["link.ts", { text: "x" }]]);
    const deps = depsFor(files, [detectorStub("oss", () => okResult([]))]);
    const symlinkDeps: ScanDeps = {
      ...deps,
      discovery: { list: () => Promise.resolve([entry("link.ts", 0o12_0000)]) },
    };
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      symlinkDeps,
    );
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "symlink",
    });
    expect(out.coverage.oss.skipped).toBe(1);
  });

  it("emits read-phase verdicts once — rejected files never reach detectors", async () => {
    const oss = detectorStub("oss", () => okResult([]));
    const readVerdicts: (readonly FileVerdict[])[] = [];
    const completed: GroupCompleted[] = [];
    const deps: ScanDeps = {
      ...depsFor(new Map([["ok.ts", { text: "x" }]]), [oss]),
      discovery: {
        list: () =>
          Promise.resolve([
            entry("gone.txt"),
            entry("link.ts", 0o12_0000),
            entry("ok.ts"),
          ]),
      },
      fileSource: {
        read: (e) => {
          if (e.path === "gone.txt") {
            return Promise.resolve({
              ok: false,
              error: { code: "file-read-failed", message: "denied" },
            } as const);
          }
          if (e.mode === 0o12_0000) {
            return Promise.resolve({ ok: false, reason: "symlink" } as const);
          }
          return Promise.resolve({
            ok: true,
            item: fileItem(e.path, "x"),
          } as const);
        },
      },
      onReadPhaseVerdicts: (files) => readVerdicts.push(files),
      onGroupCompleted: (g) => completed.push(g),
    };
    const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps);

    // One batch after the read phase: exactly the files that never
    // formed a group — the report's files[] carries them, so the
    // history writer needs them too.
    expect(readVerdicts).toEqual([
      [
        {
          path: "gone.txt",
          verdict: "error",
          code: "file-read-failed",
          findingIds: [],
        },
        {
          path: "link.ts",
          verdict: "skipped",
          reason: "symlink",
          findingIds: [],
        },
      ],
    ]);
    // Rejected files never became groups: no detector call, no
    // group-completed event, no resume keys.
    expect(oss.calls).toEqual(["ok.ts"]);
    expect(completed.map((g) => g.paths)).toEqual([["ok.ts"]]);
    expect(out.files.map((f) => f.path)).toEqual([
      "gone.txt",
      "link.ts",
      "ok.ts",
    ]);
  });

  it("a throwing file source becomes that file's error verdict", async () => {
    const oss = detectorStub("oss", () => okResult([]));
    const base = depsFor(
      new Map([
        ["bad.ts", { text: "x" }],
        ["ok.ts", { text: "y" }],
      ]),
      [oss],
    );
    const deps: ScanDeps = {
      ...base,
      fileSource: {
        read: (e) => {
          if (e.path === "bad.ts") throw new Error("adapter exploded");
          return base.fileSource.read(e, {
            rootDir: "/repo",
            maxFileBytes: 1_048_576,
          });
        },
      },
    };

    // The port contract returns results instead of throwing, but an injected
    // adapter may still throw: one bad read must not abort the whole phase.
    const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps);
    expect(out.files.find((f) => f.path === "bad.ts")).toMatchObject({
      verdict: "error",
      code: "file-read-failed",
    });
    expect(out.files.find((f) => f.path === "ok.ts")?.verdict).toBe("clean");
  });

  it("a misconfigured stream disposes the stop controller before throwing", async () => {
    const cancelled: number[] = [];
    const setTimer = (_fn: () => void, ms: number): (() => void) => {
      return () => {
        cancelled.push(ms);
      };
    };
    const deps: ScanDeps = {
      ...depsFor(new Map([["a.ts", { text: "x" }]]), []),
      deadline: { at: 5000, graceMs: 50 },
      setTimer,
    };
    // openRun arms the timer before validating streams and runs outside
    // runScan's try/finally, so this throw must still dispose the controller.
    await expect(
      runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps),
    ).rejects.toThrow();
    expect(cancelled).toEqual([5000]);
  });

  it("a throwing onReadPhaseVerdicts still disposes the stop controller", async () => {
    const cancelled: number[] = [];
    const setTimer = (_fn: () => void, ms: number): (() => void) => {
      return () => {
        cancelled.push(ms);
      };
    };
    const oss = detectorStub("oss", () => okResult([]));
    const deps: ScanDeps = {
      ...depsFor(new Map([["a.ts", { text: "x" }]]), [oss]),
      deadline: { at: 5000, graceMs: 50 },
      setTimer,
      onReadPhaseVerdicts: () => {
        throw new Error("history write failed");
      },
    };
    await expect(
      runScan({ ...BASE_CONFIG, streams: ["oss"] }, deps),
    ).rejects.toThrow("history write failed");
    expect(cancelled).toEqual([5000]);
    // The throw lands before the group fanout — nothing is dispatched.
    expect(oss.calls).toEqual([]);
  });

  it("piMaxFiles: pi is called exactly N times in sorted order", async () => {
    const files = new Map(
      ["c.ts", "a.ts", "b.ts"].map(
        (p) => [p, { text: p }] as [string, { text: string }],
      ),
    );
    const pi = detectorStub("pi", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"], piMaxFiles: 2 },
      depsFor(files, [pi]),
    );
    expect([...pi.calls].sort((a, b) => a.localeCompare(b))).toEqual([
      "a.ts",
      "b.ts",
    ]);
    expect(out.usage.piCalls).toBe(2);
    expect(out.coverage.pi).toEqual({
      checked: 2,
      skipped: 1,
      errors: 0,
    });
    // The capped group stays inside Pi's selection domain: dropping the
    // selection reason would put it in technicalSkipped while leaving it out
    // of selected, breaking `selected = checked + errors + technicalSkipped`.
    const capped = out.files.find((file) => file.path === "c.ts");
    expect(capped?.piStatus).toBe("technical-skip");
    expect(capped?.piReason).toBe("pi-file-cap");
    expect(capped?.piSelectionReason).toBeDefined();
    expect(out.piCoverage).toMatchObject({
      eligible: 3,
      selected: 3,
      checked: 2,
      technicalSkipped: 1,
      notSelected: 0,
    });
  });

  it("pi usage sums across files (a cache-hit is not a call)", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const pi = detectorStub("pi", () => ({
      status: "ok",
      findings: [],
      usage: { input: 10, output: 5 },
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      depsFor(files, [pi]),
    );
    expect(out.usage).toEqual({
      piTokens: { input: 10, output: 5 },
      piCalls: 1,
      piAttempts: 1,
    });
  });

  it("per-stream semaphore: max in-flight never exceeds the limit", async () => {
    const files = new Map(
      Array.from(
        { length: 8 },
        (_, i) => [`f${i}.ts`, { text: "x" }] as [string, { text: string }],
      ),
    );
    let inFlight = 0;
    let maxInFlight = 0;
    const pi: Detector = {
      id: "pi",
      version: "pi@test",
      scan: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return okResult([]);
      },
    };
    await runScan(
      {
        ...BASE_CONFIG,
        streams: ["pi"],
        concurrency: { files: 8, agw: 8, pi: 2, oss: 4 },
      },
      depsFor(files, [pi]),
    );
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(maxInFlight).toBeGreaterThan(0);
  });

  it("an enabled stream without a detector → throw (composition error)", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    await expect(
      runScan(
        { ...BASE_CONFIG, streams: ["pi"] },
        depsFor(files, [detectorStub("oss", () => okResult([]))]),
      ),
    ).rejects.toThrow("pi");
  });

  it("a throwing detector → typed error verdict, the run and flush survive", async () => {
    const files = new Map([
      ["bad.ts", { text: "x" }],
      ["good.ts", { text: "y" }],
    ]);
    const flushSpy = vi.fn(() => Promise.resolve());
    const oss = detectorStub("oss", (input) => {
      if (input.item.path === "bad.ts") {
        return Promise.reject(new Error("kaboom"));
      }
      return okResult([]);
    });
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [oss], {
        get: () => undefined,
        set: () => undefined,
        flush: flushSpy,
      }),
    );
    expect(out.files.find((f) => f.path === "bad.ts")).toMatchObject({
      verdict: "error",
      code: "detector-unhandled",
    });
    expect(out.files.find((f) => f.path === "good.ts")?.verdict).toBe("clean");
    expect(flushSpy).toHaveBeenCalled();
  });

  it("detector status:skipped counts as stream skip, not checked", async () => {
    const files = new Map([["big.ts", { text: "x" }]]);
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      depsFor(files, [pi]),
    );
    expect(out.coverage.pi).toEqual({ checked: 0, skipped: 1, errors: 0 });
    // A stream that never checked the file grants no "proven clean"
    // (spec finding-model) — the verdict is a generic detector skip.
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
  });

  it("one skipped stream among checked ones still denies clean", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    const oss = detectorStub("oss", () => okResult([]));
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"] },
      depsFor(files, [oss, pi]),
    );
    expect(out.coverage.pi.skipped).toBe(1);
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
  });

  it("usage burned on error paths still lands in the summary", async () => {
    const files = new Map([["a.ts", { text: "t" }]]);
    const pi = detectorStub("pi", () => ({
      status: "error",
      code: "pi-timeout",
      usage: { input: 3, output: 1 },
    }));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      depsFor(files, [pi]),
    );
    expect(out.usage.piTokens).toEqual({ input: 3, output: 1 });
  });

  it("skipped(size) files still reach scansSkipped detectors; others skip", async () => {
    const deps = depsFor(new Map(), []);
    const readDeps: ScanDeps = {
      ...deps,
      discovery: {
        list: () => Promise.resolve([entry("big.bin"), entry("plain.ts")]),
      },
      fileSource: {
        read: (e) =>
          e.path === "big.bin"
            ? Promise.resolve({ ok: false as const, reason: "size" as const })
            : Promise.resolve({
                ok: true as const,
                item: fileItem(e.path, "t"),
              }),
      },
    };
    const oss = detectorStub(
      "oss",
      (input) =>
        okResult(
          input.item.path === "big.bin"
            ? [rawFinding("credential-secret", 4, "oss@test")]
            : [],
        ),
      true,
    );
    const agw = detectorStub("agw", () => okResult([]));
    const pi = detectorStub("pi", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw", "pi"] },
      { ...readDeps, detectors: [oss, agw, pi] },
    );
    // oss saw both paths (incl. the skipped one); agw/pi saw only plain.ts.
    expect([...oss.calls].sort()).toEqual(["big.bin", "plain.ts"]);
    expect(agw.calls).toEqual(["plain.ts"]);
    expect(pi.calls).toEqual(["plain.ts"]);
    expect(out.files.find((f) => f.path === "big.bin")?.verdict).toBe(
      "flagged",
    );
    // The repo-side result on the unread file is reported as a skip.
    expect(out.coverage.oss).toEqual({ checked: 1, skipped: 1, errors: 0 });
    expect(out.coverage.agw).toEqual({ checked: 1, skipped: 1, errors: 0 });
  });

  it("determinism: two runs yield identical findings/files order", async () => {
    const files = new Map([
      ["z.ts", { text: "z" }],
      ["m.ts", { text: "m" }],
      ["a.ts", { text: "a" }],
    ]);
    const make = () =>
      detectorStub("oss", () =>
        okResult([rawFinding("internal-domain", 1, "oss@test")]),
      );
    const one = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [make()]),
    );
    const two = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      depsFor(files, [make()]),
    );
    expect(one.findings.map((f) => f.id)).toEqual(
      two.findings.map((f) => f.id),
    );
    expect(one.files).toEqual(two.files);
  });

  it("merged finding attributes to every dup path — canonical vs paths[0] order", async () => {
    // Regression: mergeCluster sorts paths by UTF-16 code unit ("Z.ts" first),
    // the dedupe canonical is the UTF-16 code-unit-minimum path ("Z.ts") —
    // keying findingIds by paths[0] used to miss and report clean when
    // the two orders diverged (locale-dependent canonical vs ordinal
    // merge sort).
    const files = new Map([
      ["Z.ts", { text: "same", sha: "same" }],
      ["a.ts", { text: "same", sha: "same" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("credential-secret", 1, "oss@1")]),
    );
    const agw = detectorStub("agw", () =>
      okResult([rawFinding("credential-secret", 1, "agw@1")]),
    );
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw"] },
      depsFor(files, [oss, agw]),
    );
    expect(out.findings).toHaveLength(1);
    const findingId = out.findings[0]?.id;
    for (const path of ["Z.ts", "a.ts"]) {
      const verdict = out.files.find((f) => f.path === path);
      expect(verdict?.verdict).toBe("flagged");
      expect(verdict?.findingIds).toContain(findingId);
    }
  });
});

// Progress / stop / deadline / resume (spec dashboard-history: "live
// progress and stop", "resume"). Serial concurrency keeps the group
// admission window small (2 × Σ enabled stream limits) so a stop leaves
// groups unprocessed instead of admitting every group at once.
const SERIAL: ScanConfig["concurrency"] = { files: 1, agw: 1, pi: 1, oss: 1 };

const sixFiles = (): Map<string, { text: string }> =>
  new Map(
    ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"].map(
      (p) => [p, { text: p }] as [string, { text: string }],
    ),
  );

describe("runScan progress, stop and resume", () => {
  it("onProgress: phases in order, done monotonic, total = groups", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
      ["c.ts", { text: "c" }],
    ]);
    const snapshots: ScanProgress[] = [];
    const oss = detectorStub("oss", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      { ...depsFor(files, [oss]), onProgress: (p) => snapshots.push(p) },
    );
    expect(snapshots.map((s) => s.phase)).toEqual([
      "discover",
      "read",
      "scan",
      "scan",
      "scan",
      "scan",
      "fuse",
      "done",
    ]);
    const scanPhase = snapshots.filter((s) => s.phase === "scan");
    expect(scanPhase.map((s) => s.done)).toEqual([0, 1, 2, 3]);
    expect(scanPhase.every((s) => s.total === 3)).toBe(true);
    expect(scanPhase.map((s) => s.pending)).toEqual([3, 2, 1, 0]);
    expect(out.status).toBe("completed");
    expect(out.progress).toEqual(snapshots.at(-1));
    expect(out.progress.perStream.oss).toEqual(out.coverage.oss);
  });

  it.each(["oss", "pi"] as const)(
    "manual abort mid-%s run leaves later groups untouched",
    async (stream) => {
      const controller = new AbortController();
      const oss = detectorStub(stream, () => {
        controller.abort();
        return okResult([]);
      });
      const out = await runScan(
        { ...BASE_CONFIG, streams: [stream], concurrency: SERIAL },
        { ...depsFor(sixFiles(), [oss]), signal: controller.signal },
      );
      // Admission window = 2 × oss limit: a and b entered dispatch; a's call
      // completed as checked, b was gated by the aborted signal and persisted
      // as skipped without a resume key. The rest never reached the gate.
      expect([...oss.calls].sort()).toEqual(["a.ts"]);
      expect(out.status).toBe("stopped-manual");
      expect(out.files.map((f) => [f.path, f.verdict])).toEqual([
        ["a.ts", "clean"],
        ["b.ts", "skipped"],
      ]);
      expect(out.coverage[stream]).toEqual({
        checked: 1,
        skipped: 1,
        errors: 0,
      });
      expect(out.progress).toMatchObject({
        done: 1,
        total: 6,
        pending: 5,
        phase: "done",
      });
    },
  );

  it.each(["oss", "pi"] as const)(
    "a signal aborted before %s dispatch leaves all groups pending",
    async (stream) => {
      const detector = detectorStub(stream, () => okResult([]));
      const completed: GroupCompleted[] = [];
      const out = await runScan(
        { ...BASE_CONFIG, streams: [stream] },
        {
          ...depsFor(sixFiles(), [detector]),
          signal: AbortSignal.abort(),
          onGroupCompleted: (group) => completed.push(group),
        },
      );
      expect(detector.calls).toEqual([]);
      expect(completed).toEqual([]);
      expect(out.status).toBe("stopped-manual");
      expect(out.files).toEqual([]);
      expect(out.progress).toMatchObject({ done: 0, total: 6, pending: 6 });
    },
  );

  it("deadline via now() polling → stopped-deadline, no timer needed", async () => {
    const clock = { t: 0 };
    const oss = detectorStub("oss", () => {
      clock.t += 60;
      return okResult([]);
    });
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
      {
        ...depsFor(sixFiles(), [oss]),
        now: () => clock.t,
        deadline: { at: 100, graceMs: 0 },
      },
    );
    expect([...oss.calls].sort()).toEqual(["a.ts", "b.ts"]);
    expect(out.status).toBe("stopped-deadline");
    expect(out.progress).toMatchObject({ done: 2, total: 6, pending: 4 });
  });

  it("deadline timer: in-flight detectors are aborted after the grace period", async () => {
    const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
    const setTimer = (fn: () => void, ms: number): (() => void) => {
      const timer = { fn, ms, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    };
    const seenAbort: string[] = [];
    // Detectors block until their signal aborts — only the grace timer
    // can release them.
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          input.signal.addEventListener("abort", () => {
            seenAbort.push(input.item.path);
            resolve({ status: "error", code: "oss-aborted" });
          });
        }),
    );
    const running = runScan(
      { ...BASE_CONFIG, streams: ["oss"], concurrency: SERIAL },
      {
        ...depsFor(sixFiles(), [oss]),
        now: () => 0,
        deadline: { at: 1000, graceMs: 50 },
        setTimer,
      },
    );
    await vi.waitFor(() => expect(oss.calls).toEqual(["a.ts"]));
    expect(timers.map((t) => t.ms)).toEqual([1000]);
    // Deadline fires: grace timer armed, detectors still running.
    timers[0]?.fn();
    expect(timers.map((t) => t.ms)).toEqual([1000, 50]);
    expect(seenAbort).toEqual([]);
    // Grace elapses: in-flight detectors get the abort. b was admitted
    // but queued on the oss semaphore — by the time it runs the signal
    // is already aborted, so the detector is gated (skipped) instead of
    // invoked on a dead signal.
    timers[1]?.fn();
    const out = await running;
    expect(seenAbort).toEqual(["a.ts"]);
    expect(out.status).toBe("stopped-deadline");
    // a's abort error and b's gate are persisted as skipped work, never as
    // detector errors. Neither counts toward done, so all six remain pending.
    expect(out.files.map((file) => [file.path, file.verdict])).toEqual([
      ["a.ts", "skipped"],
      ["b.ts", "skipped"],
    ]);
    expect(out.coverage.oss).toEqual({ checked: 0, skipped: 2, errors: 0 });
    expect(out.progress).toMatchObject({ done: 0, total: 6, pending: 6 });
  });

  it("a run that finishes before the deadline cancels its timer", async () => {
    const cancelled: number[] = [];
    const setTimer = (_fn: () => void, ms: number): (() => void) => {
      return () => {
        cancelled.push(ms);
      };
    };
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(sixFiles(), [detectorStub("oss", () => okResult([]))]),
        deadline: { at: 5000, graceMs: 50 },
        setTimer,
      },
    );
    expect(out.status).toBe("completed");
    expect(cancelled).toEqual([5000]);
  });

  it("resume: persisted keys skip the detector, still count as done/checked", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
      ["c.ts", { text: "c" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const completed: GroupCompleted[] = [];
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...depsFor(files, [oss]),
        resume: { completed: new Map([["a.ts|oss", { findings: [] }]]) },
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect([...oss.calls].sort()).toEqual(["b.ts", "c.ts"]);
    expect(out.status).toBe("completed");
    expect(out.progress).toMatchObject({ done: 3, total: 3, pending: 0 });
    expect(out.coverage.oss).toEqual({ checked: 3, skipped: 0, errors: 0 });
    // A stored empty result is confirmed-clean evidence for a.ts.
    expect(out.files.find((f) => f.path === "a.ts")?.verdict).toBe("clean");
    expect(out.findings.flatMap((f) => f.paths).sort()).toEqual([
      "b.ts",
      "c.ts",
    ]);
    // Nothing new to persist for the resumed group → no completion event.
    expect(completed.map((g) => g.paths[0]).sort()).toEqual(["b.ts", "c.ts"]);
    expect(completed.flatMap((g) => g.resumeKeys).sort()).toEqual([
      "b.ts|oss",
      "c.ts|oss",
    ]);
  });

  it("onGroupCompleted carries the dedupe group, its findings and resume keys", async () => {
    const files = new Map([
      ["a/x.ts", { text: "same", sha: "dupsha" }],
      ["b/y.ts", { text: "same", sha: "dupsha" }],
    ]);
    const oss = detectorStub("oss", () =>
      okResult([rawFinding("internal-domain", 1, "oss@test")]),
    );
    const agw = detectorStub("agw", () => ({
      status: "error",
      code: "agw-http-failed",
    }));
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss", "agw"] },
      {
        ...depsFor(files, [oss, agw]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed).toHaveLength(1);
    const group = completed[0];
    expect(group?.sha256).toBe("dupsha");
    expect(group?.paths).toEqual(["a/x.ts", "b/y.ts"]);
    expect(group?.scan.findings.map((f) => f.paths)).toEqual([
      ["a/x.ts", "b/y.ts"],
    ]);
    // An errored stream is not final: it is retried on resume.
    expect(group?.resumeKeys).toEqual(["dupsha|oss"]);
    expect(group?.scan.perStream.get("agw")).toBe("error");
  });

  it("persists each no-Pi group before the remaining scan finishes", async () => {
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    let notifySecondStarted!: () => void;
    const secondStarted = new Promise<void>((resolve) => {
      notifySecondStarted = resolve;
    });
    let notifyFirstCompleted!: () => void;
    const firstCompleted = new Promise<void>((resolve) => {
      notifyFirstCompleted = resolve;
    });
    let secondIsScanning = false;
    const oss = detectorStub("oss", async ({ item }) => {
      if (item.path === "b.ts") {
        secondIsScanning = true;
        notifySecondStarted();
        await secondGate;
      }
      return okResult([]);
    });
    const completed: GroupCompleted[] = [];
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { files: 2, agw: 1, pi: 1, oss: 2 },
      },
      {
        ...depsFor(
          new Map([
            ["a.ts", { text: "first" }],
            ["b.ts", { text: "second" }],
          ]),
          [oss],
        ),
        onGroupCompleted: (group) => {
          completed.push(group);
          if (group.paths[0] === "a.ts") notifyFirstCompleted();
        },
      },
    );
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const bothObservedBeforeRelease = await Promise.race([
      Promise.all([secondStarted, firstCompleted]).then(() => true),
      new Promise<boolean>((resolve) => {
        timeout = setTimeout(() => resolve(false), 2000);
      }),
    ]);
    if (timeout !== undefined) clearTimeout(timeout);
    releaseSecond();
    const out = await running;

    expect(bothObservedBeforeRelease).toBe(true);
    expect(secondIsScanning).toBe(true);
    expect(out.status).toBe("completed");
    expect(completed.map((group) => group.paths[0]).sort()).toEqual([
      "a.ts",
      "b.ts",
    ]);
    expect(completed).toHaveLength(2);
  });

  it("emits a group-completed event for an all-skipped group (no resume keys)", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    const pi = detectorStub("pi", () => ({
      status: "skipped",
      reason: "pi-file-too-large",
    }));
    const completed: GroupCompleted[] = [];
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      { ...depsFor(files, [pi]), onGroupCompleted: (g) => completed.push(g) },
    );
    // files[] lists the file — findings.db needs the matching row, so
    // the group emits even though no stream reached checked.
    expect(out.files[0]).toMatchObject({
      verdict: "skipped",
      reason: "detector-skip",
    });
    expect(completed).toHaveLength(1);
    expect(completed[0]?.paths).toEqual(["a.ts"]);
    // Nothing is final: skipped streams persist no resumeKey, so a
    // resume retries them instead of trusting the skip.
    expect(completed[0]?.resumeKeys).toEqual([]);
    expect(completed[0]?.scan.perStream.get("pi")).toBe("skipped");
  });

  it("a skipped stream persists no resume key — resume re-runs it", async () => {
    const files = new Map([["a.ts", { text: "x" }]]);
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...depsFor(files, [
          detectorStub("pi", () => ({
            status: "skipped",
            reason: "pi-file-too-large",
          })),
        ]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed).toHaveLength(1);
    const keys = new Set(completed.flatMap((g) => g.resumeKeys));
    expect(keys.size).toBe(0);

    const pi = detectorStub("pi", () => okResult([]));
    const second = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      { ...depsFor(files, [pi]), resume: { completed: new Map() } },
    );
    // The skipped stream was never persisted as done → the detector is
    // invoked again and the verdict converges to its real outcome.
    expect(pi.calls).toEqual(["a.ts"]);
    expect(second.files[0]?.verdict).toBe("clean");
  });

  it("stopped run + resume == one continuous run (fused findings identical)", async () => {
    const make = () => [
      detectorStub("oss", (input) =>
        okResult([
          rawFinding("internal-domain", 1, "oss@test"),
          ...(input.item.path < "d"
            ? [rawFinding("credential-secret", 7, "oss@test")]
            : []),
        ]),
      ),
      detectorStub("agw", () =>
        okResult([rawFinding("internal-domain", 1, "agw@test")]),
      ),
    ];
    const config: ScanConfig = {
      ...BASE_CONFIG,
      streams: ["oss", "agw"],
      concurrency: SERIAL,
    };
    const continuous = await runScan(config, depsFor(sixFiles(), make()));
    expect(continuous.status).toBe("completed");

    // Night one: the first detector call trips the stop.
    const controller = new AbortController();
    const firstRunEvents: GroupCompleted[] = [];
    const nightOne = make();
    const tripping: Detector[] = nightOne.map((d) => ({
      ...d,
      scan: (input: DetectorInput) => {
        controller.abort();
        return d.scan(input);
      },
    }));
    const first = await runScan(config, {
      ...depsFor(sixFiles(), tripping),
      signal: controller.signal,
      onGroupCompleted: (g) => firstRunEvents.push(g),
    });
    expect(first.status).toBe("stopped-manual");
    expect(first.progress.pending).toBeGreaterThan(0);
    // The trip aborts inside a's first stream call. That checked OSS result
    // is durable; other admitted groups are explicit skips without keys.
    expect(firstRunEvents.flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss"]);
    expect(
      firstRunEvents
        .filter((group) =>
          [...group.scan.perStream.values()].every(
            (status) => status === "skipped",
          ),
        )
        .every((group) => group.resumeKeys.length === 0),
    ).toBe(true);

    // Night two: resume with the persisted results; only the rest is
    // scanned — each key carries the stored findings of its stream.
    const nightTwo = make();
    const stored = new Map(
      firstRunEvents.flatMap((g) =>
        g.resumeKeys.map((key) => [key, { findings: g.scan.findings }]),
      ),
    );
    const secondRunEvents: GroupCompleted[] = [];
    const second = await runScan(config, {
      ...depsFor(sixFiles(), nightTwo),
      resume: { completed: stored },
      onGroupCompleted: (g) => secondRunEvents.push(g),
    });
    expect(second.status).toBe("completed");
    // oss re-scans everything except the persisted a.ts; agw persisted
    // nothing in night one, so it legitimately scans all six files.
    const [ossCalls, agwCalls] = nightTwo.map((d) => [...d.calls].sort());
    expect(ossCalls).toEqual(["b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
    expect(agwCalls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
    expect(second.progress).toMatchObject({ done: 6, total: 6, pending: 0 });

    // History = union of per-group findings from both nights → fusion.
    const merged = fuseFindings(
      [...firstRunEvents, ...secondRunEvents].flatMap((g) => g.scan.findings),
    );
    expect(merged).toEqual(continuous.findings);
    // Incomplete groups emit explicit skipped rows in night one but no
    // resume keys; they are scanned again in night two. a.ts emits OSS
    // coverage first and AGW coverage after resume.
    expect(secondRunEvents.map((g) => g.paths[0]).sort()).toEqual([
      "a.ts",
      "b.ts",
      "c.ts",
      "d.ts",
      "e.ts",
      "f.ts",
    ]);
  });

  it("ossTools subset: 'sha|oss:fio' resumes the fio-only stream, 'sha|oss' does not", async () => {
    const files = new Map([
      ["a.ts", { text: "a" }],
      ["b.ts", { text: "b" }],
    ]);
    const subsetConfig: ScanConfig = {
      ...BASE_CONFIG,
      streams: ["oss"],
      ossTools: ["fio"],
    };
    // A persisted subset key matches the same subset stream.
    const resumed = detectorStub("oss", () => okResult([]));
    await runScan(subsetConfig, {
      ...depsFor(files, [resumed]),
      resume: { completed: new Map([["a.ts|oss:fio", { findings: [] }]]) },
    });
    expect(resumed.calls).toEqual(["b.ts"]);
    // Union semantics: a historical full-coverage 'sha|oss' key never
    // satisfies a subset stream — the stream re-runs its own key.
    const full = detectorStub("oss", () => okResult([]));
    await runScan(subsetConfig, {
      ...depsFor(files, [full]),
      resume: {
        completed: new Map([
          ["a.ts|oss", { findings: [] }],
          ["b.ts|oss", { findings: [] }],
        ]),
      },
    });
    expect([...full.calls].sort()).toEqual(["a.ts", "b.ts"]);
  });

  it("a throwing onGroupCompleted stops dispatch, aborts in-flight work, drains admitted groups, then rejects", async () => {
    const order: string[] = [];
    const completions: GroupCompleted[] = [];
    const finishers = new Map<string, (result: DetectorResult) => void>();
    const startedAfterFailure: string[] = [];
    let sinkFailed = false;
    // Each detector call hangs on a deferred — it settles only through an
    // explicit test resolution or the run's abort signal, so anything
    // still running at rejection time stays visible.
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          const path = input.item.path;
          if (sinkFailed) {
            startedAfterFailure.push(path);
          }
          const state = { done: false };
          const finish = (result: DetectorResult): void => {
            if (state.done) {
              return;
            }
            state.done = true;
            order.push(`settled:${path}`);
            resolve(result);
          };
          input.signal.addEventListener("abort", () =>
            finish({ status: "error", code: "oss-aborted" }),
          );
          finishers.set(path, finish);
        }),
    );
    const sinkError = new Error("history write failed");
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
      },
      {
        ...depsFor(sixFiles(), [oss]),
        onGroupCompleted: (group) => {
          completions.push(group);
          sinkFailed = true;
          throw sinkError;
        },
      },
    );
    const observed = running.then(
      () => "resolved" as const,
      (error: unknown) => {
        order.push("rejected");
        return error;
      },
    );
    // oss limit 4 with admission window 8 → a–d detector calls are in
    // flight; e/f wait behind the stream semaphore until one slot frees.
    await vi.waitFor(() => expect(finishers.size).toBe(4));
    finishers.get("a.ts")?.(okResult([]));
    const failure = await observed;
    // Let every already-queued microtask run — a leaked dispatch or a
    // late-settling task would otherwise hide behind the rejection.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The run rejects with the original persistence error — not a
    // synthesized stop outcome, not a swallowed write.
    expect(failure).toBe(sinkError);
    // Every admitted detector settled BEFORE the rejection — nothing is
    // left running into the caller's close().
    expect(order).toEqual([
      "settled:a.ts",
      "settled:b.ts",
      "settled:c.ts",
      "settled:d.ts",
      "settled:e.ts",
      "rejected",
    ]);
    // e receives the released semaphore slot before a's sink callback
    // runs; no detector starts after the sink failure is latched.
    expect(oss.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    expect(startedAfterFailure).toEqual([]);
    // The dead sink is never called again during the b–e drain.
    expect(completions.map((g) => g.paths[0])).toEqual(["a.ts"]);
  });

  it("a throwing onProgress stops dispatch, drains admitted groups, then rejects", async () => {
    const order: string[] = [];
    const finishers = new Map<string, (result: DetectorResult) => void>();
    const sinkError = new Error("progress write failed");
    const startedAfterFailure: string[] = [];
    const postFailureProgress: ScanProgress[] = [];
    let sinkFailed = false;
    let closed = false;
    let callbacksAfterClose = 0;
    const oss = detectorStub(
      "oss",
      (input) =>
        new Promise<DetectorResult>((resolve) => {
          const path = input.item.path;
          if (sinkFailed) {
            startedAfterFailure.push(path);
          }
          const state = { done: false };
          const finish = (result: DetectorResult): void => {
            if (state.done) {
              return;
            }
            state.done = true;
            order.push(`settled:${path}`);
            resolve(result);
          };
          input.signal.addEventListener("abort", () =>
            finish({ status: "error", code: "oss-aborted" }),
          );
          finishers.set(path, finish);
        }),
    );
    const running = runScan(
      {
        ...BASE_CONFIG,
        streams: ["oss"],
        concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
      },
      {
        ...depsFor(sixFiles(), [oss]),
        onProgress: (progress) => {
          if (closed) {
            callbacksAfterClose += 1;
          }
          if (sinkFailed) {
            postFailureProgress.push(progress);
          }
          if (!sinkFailed && progress.phase === "scan" && progress.done === 1) {
            sinkFailed = true;
            throw sinkError;
          }
        },
      },
    );
    const observed = running.then(
      () => "resolved" as const,
      (error: unknown) => {
        closed = true;
        order.push("rejected");
        return error;
      },
    );
    await vi.waitFor(() => expect(finishers.size).toBe(4));
    finishers.get("a.ts")?.(okResult([]));
    const failure = await observed;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(failure).toBe(sinkError);
    expect(order).toEqual([
      "settled:a.ts",
      "settled:b.ts",
      "settled:c.ts",
      "settled:d.ts",
      "settled:e.ts",
      "rejected",
    ]);
    expect(oss.calls).toEqual(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"]);
    expect(startedAfterFailure).toEqual([]);
    expect(postFailureProgress).toEqual([]);
    expect(callbacksAfterClose).toBe(0);
  });

  it("emitted resumeKeys carry the subset stream key; full tools keep 'sha|oss'", async () => {
    const files = new Map([["a.ts", { text: "a" }]]);
    const completed: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], ossTools: ["fio"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => completed.push(g),
      },
    );
    expect(completed.flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss:fio"]);

    const full: GroupCompleted[] = [];
    await runScan(
      { ...BASE_CONFIG, streams: ["oss"], ossTools: ["gitleaks", "fio"] },
      {
        ...depsFor(files, [detectorStub("oss", () => okResult([]))]),
        onGroupCompleted: (g) => full.push(g),
      },
    );
    // The full set collapses to the historical key form — old 'sha|oss'
    // rows stay valid for resume (StreamKey contract).
    expect(full.flatMap((g) => g.resumeKeys)).toEqual(["a.ts|oss"]);
  });
});

/** A content file next to read-phase exclusions: a binary pseudo-group
 * (path-only; scansSkipped detectors may still check it) and a symlink
 * cut before any detector. */
const exclusionDeps = (detectors: readonly Detector[]): ScanDeps => {
  const base = depsFor(
    new Map([
      ["a.ts", { text: "source" }],
      ["link.ts", { text: "target" }],
    ]),
    detectors,
  );
  return {
    ...base,
    discovery: {
      list: () =>
        Promise.resolve([
          entry("a.ts"),
          entry("b.bin"),
          entry("link.ts", 0o12_0000),
        ]),
    },
    fileSource: {
      read: (e, options) =>
        e.path === "b.bin"
          ? Promise.resolve({ ok: false, reason: "binary" } as const)
          : base.fileSource.read(e, options),
    },
  };
};

// spec scan-orchestration: a read-phase exclusion is outside Pi's
// selection domain — technical-skip/file-excluded, and never part of
// eligible or technicalSkipped.
describe("runScan read-phase exclusions under Pi", () => {
  it("marks a binary pseudo-group and a symlink as excluded from Pi", async () => {
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      exclusionDeps([detectorStub("pi", () => okResult([]))]),
    );

    expect(out.files.find(({ path }) => path === "a.ts")).toMatchObject({
      verdict: "clean",
      piStatus: "checked",
    });
    expect(out.files.filter(({ path }) => path !== "a.ts")).toEqual([
      {
        path: "b.bin",
        verdict: "skipped",
        reason: "binary",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
      {
        path: "link.ts",
        verdict: "skipped",
        reason: "symlink",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);
    expect(out.piCoverage).toEqual({
      mode: "full",
      eligible: 1,
      selected: 1,
      checked: 1,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 1,
    });
    expect(out.coverage.pi).toEqual({ checked: 1, skipped: 2, errors: 0 });
  });

  it("keeps a binary flagged by oss out of Pi's eligible count", async () => {
    const oss = detectorStub(
      "oss",
      ({ item }) =>
        okResult(
          item.path === "b.bin"
            ? [rawFinding("credential-secret", 1, "oss@test")]
            : [],
        ),
      true,
    );
    const pi = detectorStub("pi", () => okResult([]));
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss", "pi"] },
      exclusionDeps([oss, pi]),
    );

    const binary = out.files.find(({ path }) => path === "b.bin");
    expect(binary).toMatchObject({
      verdict: "flagged",
      piStatus: "technical-skip",
      piReason: "file-excluded",
    });
    expect(binary?.findingIds).toHaveLength(1);
    expect(out.piCoverage).toEqual({
      mode: "full",
      eligible: 1,
      selected: 1,
      checked: 1,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 0,
      calls: 1,
    });
    expect(pi.calls).toHaveLength(1);
  });

  it("hands history the report's Pi state for a symlink", async () => {
    const readVerdicts: (readonly FileVerdict[])[] = [];
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      {
        ...exclusionDeps([detectorStub("pi", () => okResult([]))]),
        onReadPhaseVerdicts: (files) => readVerdicts.push(files),
      },
    );

    const link = out.files.find(({ path }) => path === "link.ts");
    expect(link).toMatchObject({
      piStatus: "technical-skip",
      piReason: "file-excluded",
    });
    expect(readVerdicts).toEqual([[link]]);
  });

  it("hands history read-phase verdicts without Pi state when Pi is off", async () => {
    const readVerdicts: (readonly FileVerdict[])[] = [];
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["oss"] },
      {
        ...exclusionDeps([detectorStub("oss", () => okResult([]), true)]),
        onReadPhaseVerdicts: (files) => readVerdicts.push(files),
      },
    );

    // A run without Pi must not overwrite a stored Pi state (spec
    // dashboard-history); the report still states Pi was disabled.
    expect(readVerdicts).toEqual([
      [
        {
          path: "link.ts",
          verdict: "skipped",
          reason: "symlink",
          findingIds: [],
        },
      ],
    ]);
    expect(out.files.find(({ path }) => path === "link.ts")).toMatchObject({
      piStatus: "technical-skip",
      piReason: "pi-disabled",
    });
  });

  it("counts an excluded pseudo-group as a finished Pi decision", async () => {
    const out = await runScan(
      { ...BASE_CONFIG, streams: ["pi"] },
      exclusionDeps([detectorStub("pi", () => okResult([]))]),
    );

    expect(out.progress).toMatchObject({ done: 2, total: 2, pending: 0 });
  });
});
