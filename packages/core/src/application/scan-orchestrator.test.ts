import { describe, expect, it, vi } from "vitest";

import type { Detector, Finding, StoredDetectorResult } from "../index.js";
import { normalizeFinding } from "../index.js";
import type { CacheStore } from "./cache.port.js";
import type { DiscoveredEntry } from "./discovery.port.js";
import type { ReadFileItemOptions } from "./file-source.port.js";
import {
  BASE_CONFIG,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
} from "./scan-orchestrator.fixture.js";
import type { ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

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
});
