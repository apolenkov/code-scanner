import { describe, expect, it, vi } from "vitest";

import type { Detector, Finding, StoredDetectorResult } from "../../index.js";
import { normalizeFinding } from "../../index.js";
import type { CacheStore } from "../cache-deferred/cache.port.js";
import type { DiscoveredEntry } from "../cache-deferred/discovery.port.js";
import type { ReadFileItemOptions } from "../cache-deferred/file-source.port.js";
import { createStateCell } from "../scan-stream-control/state-cell.js";
import {
  BASE_CONFIG,
  createCollector,
  depsFor,
  detectorStub,
  okResult,
  rawFinding,
} from "./scan-orchestrator.fixture.js";
import type { ScanDeps } from "./scan-orchestrator.js";
import { runScan } from "./scan-orchestrator.js";

// Cache fixtures are normalized Findings; detector stubs emit raw.
const finding = (
  ...parts: readonly [
    path: string,
    kind: "person-name" | "internal-domain",
    line: number,
    detector: Detector["id"],
  ]
): Finding =>
  normalizeFinding(rawFinding(parts[1], parts[2], "t@1"), {
    path: parts[0],
    detector: parts[3],
    reveal: false,
  });

const targetRootTest = async (): Promise<void> => {
  const base = depsFor(new Map([["a.ts", { text: "safe" }]]), [
    detectorStub("oss", () => okResult([])),
  ]);
  const readOptions = createCollector<unknown>();
  await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...base,
      fileSource: {
        ...base.fileSource,
        read: (discovered, options) => {
          readOptions.add(options);
          return base.fileSource.read(discovered, options);
        },
      },
    },
  );
  // Pass 1 hashes the file; the group re-reads it before any detector
  // call, so changed bytes are never sent (same options both times).
  expect(readOptions.items()).toEqual([
    {
      maxFileBytes: BASE_CONFIG.maxFileBytes,
      rootDir: BASE_CONFIG.targetDir,
    },
    {
      maxFileBytes: BASE_CONFIG.maxFileBytes,
      rootDir: BASE_CONFIG.targetDir,
    },
  ]);
};

describe("runScan", () => {
  it("passes the configured target root to each file read", targetRootTest);
});

const twoPhaseOrderTest = async (): Promise<void> => {
  const files = new Map([
    ["b.ts", { text: "b" }],
    ["a.ts", { text: "a" }],
    ["c.ts", { text: "c" }],
  ]);
  const calls = createCollector<string>();
  const agw = detectorStub("agw", ({ item }) => {
    calls.add(`agw:${item.path}`);
    return okResult([]);
  });
  const pi = detectorStub("pi", ({ item }) => {
    calls.add(`pi:${item.path}`);
    return okResult([]);
  });
  const out = await runScan({ ...BASE_CONFIG, streams: ["agw", "pi"] }, depsFor(files, [agw, pi]));

  const firstPiCall = calls.items().findIndex((call) => call.startsWith("pi:"));
  expect(firstPiCall).toBe(files.size);
  expect(calls.items().slice(firstPiCall)).toEqual(["pi:a.ts", "pi:b.ts", "pi:c.ts"]);
  expect(out.files.map(({ piSelectionReason }) => piSelectionReason)).toEqual([
    "full-mode",
    "full-mode",
    "full-mode",
  ]);
};

describe("runScan (part 2)", () => {
  it("finishes every first-phase stream before ordered Pi calls", twoPhaseOrderTest);
});

const recordingDeps = (
  base: ScanDeps,
  events: ReturnType<typeof createCollector<string>>,
): ScanDeps => ({
  ...base,
  fileSource: {
    ...base.fileSource,
    read: async (discovered, options) => {
      events.add(`read:${discovered.path}`);
      return base.fileSource.read(discovered, options);
    },
  },
  onDiscoveredEntries: (entries) => {
    events.add("manifest");
    expect(entries.map(({ path }) => path)).toEqual(["a.ts", "b.ts"]);
    expect(entries.every((entry) => entry.absPath.startsWith("/repo/"))).toBe(true);
  },
  onReadPhaseHashes: (entries) => {
    events.add("hashes");
    expect(entries).toEqual([
      { path: "a.ts", sha256: "sha-a" },
      { path: "b.ts", sha256: "sha-b" },
    ]);
  },
});

const manifestOrderTest = async (): Promise<void> => {
  const files = new Map([
    ["b.ts", { text: "b", sha: "sha-b" }],
    ["a.ts", { text: "a", sha: "sha-a" }],
  ]);
  const events = createCollector<string>();
  const oss = detectorStub("oss", () => {
    events.add("detector");
    return okResult([]);
  });
  await runScan({ ...BASE_CONFIG, streams: ["oss"] }, recordingDeps(depsFor(files, [oss]), events));

  // Pass 1 reads all files before the hash snapshot; each group then
  // re-reads its file right before the detector call (interleaved).
  expect(events.items().slice(0, 4)).toEqual(["manifest", "read:a.ts", "read:b.ts", "hashes"]);
  expect([...events.items().slice(4)].toSorted()).toEqual([
    "detector",
    "detector",
    "read:a.ts",
    "read:b.ts",
  ]);
};

describe("runScan (part 3)", () => {
  it(
    "captures the sorted file manifest before reading and hashes before dispatch",
    manifestOrderTest,
  );
});

const stoppedManifestTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "a", sha: "sha-a" }]]);
  const controller = new AbortController();
  controller.abort();
  const discovered = createCollector<string>();
  const hashes = createCollector<string>();
  const oss = detectorStub("oss", () => okResult([]));
  const out = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...depsFor(files, [oss]),
      signal: controller.signal,
      onDiscoveredEntries: (entries) => {
        entries.forEach(({ path }) => {
          discovered.add(path);
        });
      },
      onReadPhaseHashes: (entries) => {
        entries.forEach(({ sha256 }) => {
          hashes.add(sha256);
        });
      },
    },
  );

  expect(discovered.items()).toEqual(["a.ts"]);
  expect(hashes.items()).toEqual(["sha-a"]);
  expect(oss.calls).toEqual([]);
  expect(out.status).toBe("stopped-manual");
  expect(out.progress.pending).toBe(1);
};

describe("runScan (part 4)", () => {
  it(
    "records the manifest and read hashes when stop prevents detector dispatch",
    stoppedManifestTest,
  );
});

const emptyDiscoveryTest = async (): Promise<void> => {
  const snapshots = createCollector<unknown>();
  const oss = detectorStub("oss", () => okResult([]));
  await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    {
      ...depsFor(new Map(), [oss]),
      onDiscoveredEntries: (entries) => {
        snapshots.add(entries);
      },
      onReadPhaseHashes: (entries) => {
        snapshots.add(entries);
      },
    },
  );
  expect(snapshots.items()).toEqual([[], []]);
};

describe("runScan (part 5)", () => {
  it("emits both snapshots for an empty discovery result", emptyDiscoveryTest);
});

const pseudoGroupHashesTest = async (): Promise<void> => {
  const hashes = createCollector<{ readonly path: string; readonly sha256: string }>();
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
      onReadPhaseHashes: (entries) => {
        entries.forEach((entry) => {
          hashes.add(entry);
        });
      },
    },
  );
  expect(hashes.items()).toEqual([]);
};

describe("runScan (part 6)", () => {
  it("omits path-only pseudo-groups from the content-hash snapshot", pseudoGroupHashesTest);
});

const expectSnapshotRejection = async (
  deps: ScanDeps,
  hook: Partial<ScanDeps>,
  error: Error,
): Promise<void> => {
  await expect(runScan({ ...BASE_CONFIG, streams: ["oss"] }, { ...deps, ...hook })).rejects.toBe(
    error,
  );
};

interface SnapshotThrowSetup {
  readonly deps: ScanDeps;
  readonly read: ReturnType<typeof vi.fn>;
  readonly oss: ReturnType<typeof detectorStub>;
  readonly error: Error;
}

const snapshotThrowSetup = (): SnapshotThrowSetup => {
  const error = new Error("snapshot failed");
  const oss = detectorStub("oss", () => okResult([]));
  const base = depsFor(new Map([["a.ts", { text: "a" }]]), [oss]);
  const read = vi.fn((discovered: DiscoveredEntry, options: ReadFileItemOptions) =>
    base.fileSource.read(discovered, options),
  );
  return {
    error,
    read,
    oss,
    deps: { ...base, fileSource: { ...base.fileSource, read } },
  };
};

const snapshotThrowTest = async (): Promise<void> => {
  const { deps, read, oss, error } = snapshotThrowSetup();
  await expectSnapshotRejection(
    deps,
    {
      onDiscoveredEntries: () => {
        throw error;
      },
    },
    error,
  );
  expect(read).not.toHaveBeenCalled();
  expect(oss.calls).toEqual([]);
  await expectSnapshotRejection(
    deps,
    {
      onReadPhaseHashes: () => {
        throw error;
      },
    },
    error,
  );
  expect(oss.calls).toEqual([]);
};

describe("runScan (part 7)", () => {
  it("aborts before dispatch when either manifest snapshot sink throws", snapshotThrowTest);
});

const fusedVerdictsTest = async (): Promise<void> => {
  const files = new Map([
    ["b.ts", { text: "b" }],
    ["a.ts", { text: "a" }],
  ]);
  const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
  const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [oss]));
  expect(out.files.map((f) => f.path)).toEqual(["a.ts", "b.ts"]);
  expect(out.files.every((f) => f.verdict === "flagged")).toBe(true);
  expect(out.findings).toHaveLength(2);
  expect(out.coverage.oss).toEqual({
    checked: 2,
    skipped: 0,
    errors: 0,
  });
};

describe("runScan (part 8)", () => {
  it("fuses findings and sorts verdicts by path", fusedVerdictsTest);
});

const detectorErrorTest = async (): Promise<void> => {
  const files = new Map([
    ["bad.ts", { text: "x" }],
    ["good.ts", { text: "y" }],
  ]);
  const oss = detectorStub("oss", (input) =>
    input.item.path === "bad.ts" ? { status: "error", code: "oss-boom" } : okResult([]),
  );
  const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [oss]));
  const bad = out.files.find((f) => f.path === "bad.ts");
  const good = out.files.find((f) => f.path === "good.ts");
  expect(bad?.verdict).toBe("error");
  expect(bad).toMatchObject({ code: "detector-error" });
  expect(good?.verdict).toBe("clean");
  expect(out.coverage.oss.errors).toBe(1);
};

describe("runScan (part 9)", () => {
  it("a detector error on a file → verdict error, the run continues", detectorErrorTest);
});

const dedupeTest = async (): Promise<void> => {
  const files = new Map([
    ["a/x.ts", { text: "same", sha: "dupsha" }],
    ["b/y.ts", { text: "same", sha: "dupsha" }],
  ]);
  const oss = detectorStub("oss", () => okResult([rawFinding("internal-domain", 1, "oss@test")]));
  const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [oss]));
  expect(oss.calls).toHaveLength(1);
  const f = out.findings[0];
  expect([...(f?.paths ?? [])].sort((a, b) => a.localeCompare(b))).toEqual(["a/x.ts", "b/y.ts"]);
  expect(out.files.every((v) => v.verdict === "flagged")).toBe(true);
  // Coverage counts files, not dedupe groups: one scan covered both paths.
  expect(out.coverage.oss).toEqual({ checked: 2, skipped: 0, errors: 0 });
};

describe("runScan (part 10)", () => {
  it("dedupe: equal sha256 scans once, paths attributed to all", dedupeTest);
});

const cacheHitTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "t", sha: "sha-a" }]]);
  const cachedFinding = finding("old.ts", "internal-domain", 3, "oss");
  const setSpy = vi.fn();
  const cache: CacheStore = {
    get: () => ({ findings: [cachedFinding] }),
    set: setSpy,
    flush: () => Promise.resolve(),
  };
  const oss = detectorStub("oss", () => okResult([]));
  const out = await runScan({ ...BASE_CONFIG, streams: ["oss"] }, depsFor(files, [oss], cache));
  expect(oss.calls).toHaveLength(0);
  expect(setSpy).not.toHaveBeenCalled();
  // id and paths are recomputed for the current group (a.ts, not old.ts).
  expect(out.findings[0]?.paths).toEqual(["a.ts"]);
  expect(out.findings[0]?.id).toBe(finding("a.ts", "internal-domain", 3, "oss").id);
};

describe("runScan (part 11)", () => {
  it("cache-hit: detector not called, findings re-attributed to the current group", cacheHitTest);
});

const memoryCacheStore = (): {
  readonly cache: CacheStore;
  readonly values: ReturnType<typeof createStateCell<ReadonlyMap<string, StoredDetectorResult>>>;
} => {
  const values = createStateCell<ReadonlyMap<string, StoredDetectorResult>>(new Map());
  return {
    values,
    cache: {
      get: (key) => values.get().get(key),
      set: (key, result) => {
        values.set(new Map([...values.get(), [key, result]]));
      },
      flush: () => Promise.resolve(),
    },
  };
};

const versionChangeTest = async (): Promise<void> => {
  const files = new Map([["a.ts", { text: "same content", sha: "same-content-sha" }]]);
  const { cache, values } = memoryCacheStore();
  const previous = {
    ...detectorStub("oss", () => okResult([])),
    version: "oss@0.1.0",
  };
  const first = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    depsFor(files, [previous], cache),
  );
  expect(first.findings).toEqual([]);
  expect([...values.get().values()]).toEqual([{ findings: [] }]);

  const currentBase = detectorStub("oss", () =>
    okResult([rawFinding("internal-domain", 1, "oss@0.1.1")]),
  );
  const current = { ...currentBase, version: "oss@0.1.1" };
  const second = await runScan(
    { ...BASE_CONFIG, streams: ["oss"] },
    depsFor(files, [current], cache),
  );

  expect(currentBase.calls).toEqual(["a.ts"]);
  expect(second.findings.map((entry) => entry.kind)).toEqual(["internal-domain"]);
  expect(values.get().size).toBe(2);
};

describe("runScan (part 12)", () => {
  it("rechecks an empty OSS cache entry after its detector version changes", versionChangeTest);
});
