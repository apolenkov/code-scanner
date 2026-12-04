import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import type { HistoryStore, OpenScanInput } from "./history-store.js";
import { HistoryOwnershipError, openHistory } from "./index.js";

const dirs: string[] = [];
const stores: HistoryStore[] = [];
const REGULAR_MODE = 0o10_0644;
const EXECUTABLE_MODE = 0o10_0755;
const SYMLINK_MODE = 0o12_0000;
const GITLINK_MODE = 0o16_0000;

const dbPath = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-manifest-"));
  dirs.push(dir);
  return join(dir, "history.db");
};

const openStore = (path: string, now?: () => number): HistoryStore => {
  const store =
    now === undefined ? openHistory(path) : openHistory(path, { now });
  stores.push(store);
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

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("scan manifest", () => {
  it("distinguishes an empty complete manifest from an absent one", () => {
    const path = dbPath();
    const store = openStore(path);
    store.openScan(scanInput("empty"));

    expect(store.manifest("missing")).toBeUndefined();
    expect(store.manifest("empty")).toBeUndefined();
    store.recordManifest("empty", []);

    expect(store.manifest("empty")).toEqual([]);
    expect(store.files("empty")).toEqual([]);
    const raw = new DatabaseSync(path);
    expect(
      raw
        .prepare("SELECT manifest_complete FROM scans WHERE id = 'empty'")
        .get(),
    ).toEqual({ manifest_complete: 1 });
    expect(raw.prepare("SELECT * FROM scan_manifest").all()).toEqual([]);
    raw.close();
    expect(() => store.recordManifest("empty", [])).toThrow(/manifest/i);
  });

  it("looks up one manifest entry without reading the whole manifest", () => {
    const store = openStore(dbPath());
    store.openScan(scanInput("scan-1"));
    expect(store.manifestEntry("scan-1", "src/a.ts")).toBeUndefined();
    store.recordManifest("scan-1", [
      { path: "src/a.ts", mode: REGULAR_MODE },
      { path: "bin/tool", mode: EXECUTABLE_MODE },
    ]);
    store.recordManifestHashes("scan-1", [
      { path: "src/a.ts", sha256: sha("a") },
    ]);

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
  });

  it("stores original paths and modes without creating file rows", () => {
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
    expect(store.manifest("scan-1", 2)).toEqual([
      { path: "bin/tool", mode: EXECUTABLE_MODE },
      { path: "links/current", mode: SYMLINK_MODE },
    ]);
    expect(store.files("scan-1")).toEqual([]);
  });

  it("rolls back invalid and duplicate batches and rejects replacement", () => {
    const store = openStore(dbPath());
    store.openScan(scanInput("scan-1"));

    expect(() =>
      store.recordManifest("scan-1", [
        { path: "src/a.ts", mode: REGULAR_MODE },
        { path: "src/../outside", mode: REGULAR_MODE },
      ]),
    ).toThrow(/path/i);
    expect(store.manifest("scan-1")).toBeUndefined();

    expect(() =>
      store.recordManifest("scan-1", [
        { path: "src/a.ts", mode: REGULAR_MODE },
        { path: "src/invalid-mode.ts", mode: 0 },
      ]),
    ).toThrow(/mode/i);
    expect(store.manifest("scan-1")).toBeUndefined();

    expect(() =>
      store.recordManifest("scan-1", [
        { path: "src/a.ts", mode: REGULAR_MODE },
        { path: "src/a.ts", mode: REGULAR_MODE },
      ]),
    ).toThrow();
    expect(store.manifest("scan-1")).toBeUndefined();

    const original = [{ path: "src/a.ts", mode: REGULAR_MODE }];
    store.recordManifest("scan-1", original);
    expect(() =>
      store.recordManifest("scan-1", [
        { path: "src/other.ts", mode: REGULAR_MODE },
      ]),
    ).toThrow(/manifest/i);
    expect(store.manifest("scan-1")).toEqual(original);
  });

  it("fills original hashes once and preserves undispatched paths on resume", () => {
    const store = openStore(dbPath());
    store.openScan(scanInput("scan-1"));
    store.recordManifest("scan-1", [
      { path: "src/a.ts", mode: REGULAR_MODE },
      { path: "src/b.ts", mode: REGULAR_MODE },
      { path: "src/not-dispatched.ts", mode: REGULAR_MODE },
    ]);

    expect(() =>
      store.recordManifestHashes("scan-1", [
        { path: "src/a.ts", sha256: sha("a") },
        { path: "src/b.ts", sha256: "invalid" },
      ]),
    ).toThrow(/sha/i);
    expect(store.manifest("scan-1")).toEqual([
      { path: "src/a.ts", mode: REGULAR_MODE },
      { path: "src/b.ts", mode: REGULAR_MODE },
      { path: "src/not-dispatched.ts", mode: REGULAR_MODE },
    ]);

    store.recordManifestHashes("scan-1", [
      { path: "src/a.ts", sha256: sha("a") },
      { path: "src/unknown.ts", sha256: sha("f") },
    ]);
    expect(
      store.finishScan("scan-1", "stopped-manual", { stopped: true }, 200),
    ).toBe(true);
    store.resumeScan("scan-1", { startedAt: 300 });
    store.recordManifestHashes("scan-1", [
      { path: "src/a.ts", sha256: sha("b") },
      { path: "src/b.ts", sha256: sha("c") },
    ]);

    expect(store.manifest("scan-1")).toEqual([
      { path: "src/a.ts", mode: REGULAR_MODE, sha256: sha("a") },
      { path: "src/b.ts", mode: REGULAR_MODE, sha256: sha("c") },
      { path: "src/not-dispatched.ts", mode: REGULAR_MODE },
    ]);
    expect(store.files("scan-1")).toEqual([]);
  });

  it("fences manifest writes when run ownership is lost", () => {
    const path = dbPath();
    let now = 1000;
    const store = openStore(path, () => now);
    const ownerA = store.acquireRun("scan-1", "owner-a", 10);
    expect(ownerA).toBe("owner-a");
    if (ownerA === undefined) {
      throw new Error("expected owner-a lock");
    }
    store.openScan(scanInput("scan-1"), ownerA);

    now = 2000;
    const ownerB = store.acquireRun("scan-1", "owner-b", 10);
    expect(ownerB).toBe("owner-b");
    if (ownerB === undefined) {
      throw new Error("expected owner-b lock");
    }
    expect(() =>
      store.recordManifest(
        "scan-1",
        [{ path: "src/a.ts", mode: REGULAR_MODE }],
        ownerA,
      ),
    ).toThrow(HistoryOwnershipError);
    expect(store.manifest("scan-1")).toBeUndefined();

    store.recordManifest(
      "scan-1",
      [{ path: "src/a.ts", mode: REGULAR_MODE }],
      ownerB,
    );
    expect(() =>
      store.recordManifestHashes(
        "scan-1",
        [{ path: "src/a.ts", sha256: sha("a") }],
        ownerA,
      ),
    ).toThrow(HistoryOwnershipError);
    store.recordManifestHashes(
      "scan-1",
      [{ path: "src/a.ts", sha256: sha("a") }],
      ownerB,
    );
    expect(store.manifest("scan-1")).toEqual([
      { path: "src/a.ts", mode: REGULAR_MODE, sha256: sha("a") },
    ]);
  });
});
