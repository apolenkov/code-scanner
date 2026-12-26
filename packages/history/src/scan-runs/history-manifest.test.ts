import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, onTestFinished } from "vitest";

import type { HistoryStore, OpenScanInput, ScanManifestPath } from "../history-store.js";
import { HistoryOwnershipError, openHistory } from "../index.js";
import { testClock } from "../test-clock.fixture.js";

const REGULAR_MODE = 0o10_0644;
const EXECUTABLE_MODE = 0o10_0755;
const SYMLINK_MODE = 0o12_0000;
const GITLINK_MODE = 0o16_0000;

const dbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-manifest-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return join(dir, "history.db");
};

const openStore = (path: string, now?: () => number): HistoryStore => {
  const store = now === undefined ? openHistory(path) : openHistory(path, { now });
  onTestFinished(() => {
    store.close();
  });
  return store;
};

const scanInput = (id: string): OpenScanInput => ({
  id,
  targetDir: "/repo",
  streams: ["oss"],
  configHash: "cfg",
  reveal: false,
  total: 3,
  startedAt: 100,
  request: {
    v: 1,
    streams: ["oss"],
    judge: "off",
    maxFileBytes: 1_048_576,
    inputHashes: {
      internalDomains: "domains",
      roster: "roster",
      customSpecs: "specs",
    },
    detectors: ["oss@1"],
  },
});

const sha = (character: string): string => character.repeat(64);

const expectManifestRejected = (
  store: HistoryStore,
  entries: readonly ScanManifestPath[],
  matcher: RegExp | undefined,
): void => {
  if (matcher === undefined) {
    expect(() => {
      store.recordManifest("scan-1", entries);
    }).toThrow();
  } else {
    expect(() => {
      store.recordManifest("scan-1", entries);
    }).toThrow(matcher);
  }
  expect(store.manifest("scan-1")).toBeUndefined();
};

const runEmptyManifest = (): void => {
  const path = dbPath();
  const store = openStore(path);
  store.openScan(scanInput("empty"));

  expect(store.manifest("missing")).toBeUndefined();
  expect(store.manifestSize("missing")).toBeUndefined();
  expect(store.manifestSize("empty")).toBeUndefined();
  expect(store.manifest("empty")).toBeUndefined();
  store.recordManifest("empty", []);

  expect(store.manifest("empty")).toEqual([]);
  expect(store.manifestSize("empty")).toBe(0);
  expect(store.files("empty")).toEqual([]);
  const raw = new DatabaseSync(path);
  expect(raw.prepare("SELECT manifest_complete FROM scans WHERE id = 'empty'").get()).toEqual({
    manifest_complete: 1,
  });
  expect(raw.prepare("SELECT * FROM scan_manifest").all()).toEqual([]);
  raw.close();
  expect(() => {
    store.recordManifest("empty", []);
  }).toThrow(/manifest/i);
};

const emptyManifestTest = (): void => {
  it("distinguishes an empty complete manifest from an absent one", runEmptyManifest);
};

const runManifestEntry = (): void => {
  const store = openStore(dbPath());
  store.openScan(scanInput("scan-1"));
  expect(store.manifestEntry("scan-1", "src/a.ts")).toBeUndefined();
  store.recordManifest("scan-1", [
    { path: "src/a.ts", mode: REGULAR_MODE },
    { path: "bin/tool", mode: EXECUTABLE_MODE },
  ]);
  store.recordManifestHashes("scan-1", [{ path: "src/a.ts", sha256: sha("a") }]);

  expect(store.manifestEntry("scan-1", "src/a.ts")).toEqual({
    path: "src/a.ts",
    mode: REGULAR_MODE,
    sha256: sha("a"),
  });
  expect(store.manifestEntry("scan-1", "bin/tool")).toEqual({
    path: "bin/tool",
    mode: EXECUTABLE_MODE,
  });
  expect(store.manifestEntry("scan-1", "src/missing.ts")).toBeNull();
  expect(store.manifestEntry("missing", "src/a.ts")).toBeUndefined();
};

const manifestEntryTest = (): void => {
  it("looks up one manifest entry without reading the whole manifest", runManifestEntry);
};

const runStoredPaths = (): void => {
  const store = openStore(dbPath());
  store.openScan(scanInput("scan-1"));
  store.recordManifest("scan-1", [
    { path: "src/a.ts", mode: REGULAR_MODE },
    { path: "bin/tool", mode: EXECUTABLE_MODE },
    { path: "links/current", mode: SYMLINK_MODE },
    { path: "submodule", mode: GITLINK_MODE },
  ]);

  expect(store.manifest("scan-1")).toEqual([
    { path: "bin/tool", mode: EXECUTABLE_MODE },
    { path: "links/current", mode: SYMLINK_MODE },
    { path: "src/a.ts", mode: REGULAR_MODE },
    { path: "submodule", mode: GITLINK_MODE },
  ]);
  expect(store.manifestSize("scan-1")).toBe(4);
  expect(store.manifest("scan-1", 2)).toEqual([
    { path: "bin/tool", mode: EXECUTABLE_MODE },
    { path: "links/current", mode: SYMLINK_MODE },
  ]);
  expect(store.files("scan-1")).toEqual([]);
};

const storedPathsTest = (): void => {
  it("stores original paths and modes without creating file rows", runStoredPaths);
};

const expectRollbackBatches = (store: HistoryStore): void => {
  expectManifestRejected(
    store,
    [
      { path: "src/a.ts", mode: REGULAR_MODE },
      { path: "src/../outside", mode: REGULAR_MODE },
    ],
    /path/i,
  );
  expectManifestRejected(
    store,
    [
      { path: "src/a.ts", mode: REGULAR_MODE },
      { path: "src/invalid-mode.ts", mode: 0 },
    ],
    /mode/i,
  );
  expectManifestRejected(
    store,
    [
      { path: "src/a.ts", mode: REGULAR_MODE },
      { path: "src/a.ts", mode: REGULAR_MODE },
    ],
    undefined,
  );
};

const runRollback = (): void => {
  const store = openStore(dbPath());
  store.openScan(scanInput("scan-1"));
  expectRollbackBatches(store);

  const original = [{ path: "src/a.ts", mode: REGULAR_MODE }];
  store.recordManifest("scan-1", original);
  expect(() => {
    store.recordManifest("scan-1", [{ path: "src/other.ts", mode: REGULAR_MODE }]);
  }).toThrow(/manifest/i);
  expect(store.manifest("scan-1")).toEqual(original);
};

const rollbackTest = (): void => {
  it("rolls back invalid and duplicate batches and rejects replacement", runRollback);
};

const initialHashManifest: readonly ScanManifestPath[] = [
  { path: "src/a.ts", mode: REGULAR_MODE },
  { path: "src/b.ts", mode: REGULAR_MODE },
  { path: "src/not-dispatched.ts", mode: REGULAR_MODE },
];

const openHashManifestStore = (): HistoryStore => {
  const store = openStore(dbPath());
  store.openScan(scanInput("scan-1"));
  store.recordManifest("scan-1", initialHashManifest);
  return store;
};

const expectInvalidHashRejected = (store: HistoryStore): void => {
  expect(() => {
    store.recordManifestHashes("scan-1", [
      { path: "src/a.ts", sha256: sha("a") },
      { path: "src/b.ts", sha256: "invalid" },
    ]);
  }).toThrow(/sha/i);
  expect(store.manifest("scan-1")).toEqual(initialHashManifest);
};

const expectFilledHashes = (store: HistoryStore): void => {
  expect(store.manifest("scan-1")).toEqual([
    { path: "src/a.ts", mode: REGULAR_MODE, sha256: sha("a") },
    { path: "src/b.ts", mode: REGULAR_MODE, sha256: sha("c") },
    { path: "src/not-dispatched.ts", mode: REGULAR_MODE },
  ]);
  expect(store.files("scan-1")).toEqual([]);
};

const runHashFill = (): void => {
  const store = openHashManifestStore();
  expectInvalidHashRejected(store);
  store.recordManifestHashes("scan-1", [
    { path: "src/a.ts", sha256: sha("a") },
    { path: "src/unknown.ts", sha256: sha("f") },
  ]);
  expect(store.finishScan("scan-1", "stopped-manual", { stopped: true }, 200)).toBe(true);
  store.resumeScan("scan-1", { startedAt: 300 });
  store.recordManifestHashes("scan-1", [
    { path: "src/a.ts", sha256: sha("b") },
    { path: "src/b.ts", sha256: sha("c") },
  ]);
  expectFilledHashes(store);
};

const hashFillTest = (): void => {
  it("fills original hashes once and preserves undispatched paths on resume", runHashFill);
};

const runFencedManifest = (): void => {
  const path = dbPath();
  const clock = testClock(1000);
  const store = openStore(path, clock.now);
  const ownerA = store.acquireRun("scan-1", "owner-a", 10);
  expect(ownerA).toBe("owner-a");
  if (ownerA === undefined) {
    throw new Error("expected owner-a lock");
  }
  store.openScan(scanInput("scan-1"), ownerA);

  clock.set(2000);
  const ownerB = store.acquireRun("scan-1", "owner-b", 10);
  expect(ownerB).toBe("owner-b");
  if (ownerB === undefined) {
    throw new Error("expected owner-b lock");
  }
  expect(() => {
    store.recordManifest("scan-1", [{ path: "src/a.ts", mode: REGULAR_MODE }], ownerA);
  }).toThrow(HistoryOwnershipError);
  expect(store.manifest("scan-1")).toBeUndefined();

  store.recordManifest("scan-1", [{ path: "src/a.ts", mode: REGULAR_MODE }], ownerB);
  expect(() => {
    store.recordManifestHashes("scan-1", [{ path: "src/a.ts", sha256: sha("a") }], ownerA);
  }).toThrow(HistoryOwnershipError);
  store.recordManifestHashes("scan-1", [{ path: "src/a.ts", sha256: sha("a") }], ownerB);
  expect(store.manifest("scan-1")).toEqual([
    { path: "src/a.ts", mode: REGULAR_MODE, sha256: sha("a") },
  ]);
};

const fencedManifestTest = (): void => {
  it("fences manifest writes when run ownership is lost", runFencedManifest);
};

describe("scan manifest", () => {
  emptyManifestTest();
  manifestEntryTest();
  storedPathsTest();
  rollbackTest();
  hashFillTest();
  fencedManifestTest();
});
