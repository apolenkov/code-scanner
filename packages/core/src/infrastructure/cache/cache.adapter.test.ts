import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { Detector } from "../../application/ports/detector.port.js";
import type {
  ScanConfig,
  ScanDeps,
} from "../../application/scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../../application/scan-orchestrator/scan-orchestrator.js";
import type { Finding } from "../../domain/finding/finding.js";
import { sha256Hex } from "../../domain/sha256.js";
import { cacheKey, createFileCacheStore } from "./cache.adapter.js";

const finding: Finding = {
  id: "0123456789abcdef",
  paths: ["src/a.ts", "src/copy.ts"],
  kind: "credential-secret",
  detectors: ["oss"],
  severity: "high",
  span: { startLine: 3, endLine: 3 },
  excerpt: "AK…LE [20]",
  confidence: "high",
  detectorVersion: "oss@1.0.0",
  engines: ["gitleaks"],
  ruleId: "corp-internal-domain",
};

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-cache-test-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const forEachSequential = async <T>(
  items: readonly T[],
  action: (item: T) => Promise<void>,
): Promise<void> => {
  await items.reduce((previous, item) => previous.then(() => action(item)), Promise.resolve());
};

describe("cacheKey", () => {
  it("is a deterministic 64-char hex digest", () => {
    const key = cacheKey("a".repeat(64), "oss@1.0.0", "cfg-hash");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(cacheKey("a".repeat(64), "oss@1.0.0", "cfg-hash")).toBe(key);
  });

  it("differs when any component differs", () => {
    const base = cacheKey("a".repeat(64), "oss@1.0.0", "cfg-hash");
    expect(cacheKey("b".repeat(64), "oss@1.0.0", "cfg-hash")).not.toBe(base);
    expect(cacheKey("a".repeat(64), "oss@1.0.1", "cfg-hash")).not.toBe(base);
    expect(cacheKey("a".repeat(64), "oss@1.0.0", "other-cfg")).not.toBe(base);
  });

  it("includes the finding-normalization contract version", () => {
    const components = ["a".repeat(64), "oss@1.0.0", "cfg-hash"] as const;
    const previousDigest = sha256Hex(JSON.stringify(components));

    expect(cacheKey(...components)).not.toBe(previousDigest);
  });
});

const retryConfig: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss"],
  maxFileBytes: 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const retryFileSource: ScanDeps["fileSource"] = {
  read: (entry) =>
    Promise.resolve({
      ok: true,
      item: {
        ...entry,
        sha256: "a".repeat(64),
        sizeBytes: 4,
        text: "safe",
      },
    }),
};

const retryDeps = (dir: string, scan: Detector["scan"]): ScanDeps => ({
  detectors: [{ id: "oss", version: "oss@test", scan }],
  discovery: {
    list: () => Promise.resolve([{ path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 }]),
  },
  fileSource: retryFileSource,
  cache: createFileCacheStore(dir),
  now: () => 0,
  monotonicNow: () => 0,
  streamRetry: { maxAttempts: 1 },
  setTimer: (fn) => {
    fn();
    return () => undefined;
  },
});

describe("createFileCacheStore", () => {
  it("persists a successful retry for reuse by the next cache instance", async () => {
    const dir = tempDir();
    const scan = vi
      .fn<Detector["scan"]>()
      .mockResolvedValueOnce({ status: "error", code: "temporary-failure" })
      .mockResolvedValue({ status: "ok", findings: [] });
    const first = await runScan(retryConfig, retryDeps(dir, scan));
    expect(first.coverage.oss.checked).toBe(1);
    expect(scan).toHaveBeenCalledTimes(2);
    const second = await runScan(retryConfig, retryDeps(dir, scan));
    expect(second.coverage.oss.checked).toBe(1);
    expect(scan).toHaveBeenCalledTimes(2);
  });
  it("serves a set value from memory before flush", () => {
    const store = createFileCacheStore(join(tempDir(), "cache"));
    const key = cacheKey("s".repeat(64), "v1", "c");
    store.set(key, { findings: [finding] });
    expect(store.get(key)).toEqual({ findings: [finding] });
  });
  it("returns undefined for an unknown key", () => {
    const store = createFileCacheStore(join(tempDir(), "cache"));
    expect(store.get(cacheKey("x".repeat(64), "v1", "c"))).toBeUndefined();
  });
});

describe("createFileCacheStore (part 2)", () => {
  it("persists findings to disk on flush — readable by a fresh store", async () => {
    const dir = join(tempDir(), "cache");
    const key = cacheKey("p".repeat(64), "v1", "c");
    const first = createFileCacheStore(dir);
    first.set(key, { findings: [finding] });
    await first.flush();

    const second = createFileCacheStore(dir);
    expect(second.get(key)).toEqual({ findings: [finding] });
  });
  it("reads a stored classifier-sensitive finding from the Laya era", () => {
    const dir = tempDir();
    const key = cacheKey("c".repeat(64), "laya-adapter-2", "c");
    const legacy = {
      ...finding,
      kind: "classifier-sensitive",
      detectors: ["laya"],
      detectorVersion: "laya@1",
    };
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({ schemaVersion: 4, findings: [legacy] }),
      "utf8",
    );

    expect(createFileCacheStore(dir).get(key)?.findings).toEqual([legacy]);
  });
});

describe("createFileCacheStore (part 3)", () => {
  it("reads entries without engine or rule provenance as unknown", () => {
    const dir = tempDir();
    const key = cacheKey("l".repeat(64), "v1", "c");
    const legacyFinding: Finding = {
      id: finding.id,
      paths: finding.paths,
      kind: finding.kind,
      detectors: finding.detectors,
      severity: finding.severity,
      ...(finding.span === undefined ? {} : { span: finding.span }),
      excerpt: finding.excerpt,
      confidence: finding.confidence,
      detectorVersion: finding.detectorVersion,
    };
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({ schemaVersion: 4, findings: [legacyFinding] }),
      "utf8",
    );

    const store = createFileCacheStore(dir);
    expect(store.get(key)).toEqual({ findings: [legacyFinding] });
    expect(store.get(key)?.findings[0]?.engines).toBeUndefined();
    expect(store.get(key)?.findings[0]?.ruleId).toBeUndefined();
  });
});

describe("createFileCacheStore (part 4)", () => {
  it("does not hydrate an old v1/v2 entry under either cache digest", () => {
    const [sha, detectorVersion, configHash] = [
      "n".repeat(64),
      "oss@1.0.0",
      "normalization-v1-config",
    ] as const;
    const previousDigest = sha256Hex(JSON.stringify([sha, detectorVersion, configHash]));
    const currentDigest = cacheKey(sha, detectorVersion, configHash);
    const dir = tempDir();
    try {
      const emptyV1 = JSON.stringify({ schemaVersion: 1, findings: [] });
      // The latest old envelope cannot carry this run's current contract,
      // so it reads as a miss and the detector re-runs.
      const findingsV3 = JSON.stringify({ schemaVersion: 3, findings: [] });
      writeFileSync(join(dir, `${previousDigest}.json`), emptyV1, "utf8");
      writeFileSync(join(dir, `${currentDigest}.json`), findingsV3, "utf8");

      expect(createFileCacheStore(dir).get(currentDigest)).toBeUndefined();
      expect(currentDigest).not.toBe(previousDigest);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("createFileCacheStore (part 5)", () => {
  it("round-trips a current-version clean empty result", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const key = cacheKey("e".repeat(64), "oss@1.0.0", "cfg-clean");
    const first = createFileCacheStore(dir);
    try {
      first.set(key, { findings: [] });
      await first.flush();

      const envelope = JSON.parse(readFileSync(join(dir, `${key}.json`), "utf8")) as {
        schemaVersion: number;
        findings: readonly Finding[];
      };
      expect(envelope).toEqual({ schemaVersion: 4, findings: [] });
      expect(createFileCacheStore(dir).get(key)).toEqual({ findings: [] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("createFileCacheStore (part 6)", () => {
  it("treats a Laya-era envelope carrying an assessment as a miss", () => {
    const dir = tempDir();
    const key = cacheKey("a".repeat(64), "v1", "c");
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({
        schemaVersion: 4,
        findings: [],
        layaAssessment: {
          status: "not-reviewed",
          reason: "laya-not-evaluated",
        },
      }),
      "utf8",
    );

    expect(createFileCacheStore(dir).get(key)).toBeUndefined();
  });
});

describe("createFileCacheStore (part 7)", () => {
  it.each<[string, Record<string, unknown>]>([
    ["envelope", { schemaVersion: 4, findings: [], rawState: "password=EXAMPLE" }],
    [
      "finding",
      {
        schemaVersion: 4,
        findings: [{ ...finding, rawState: "password=EXAMPLE" }],
      },
    ],
  ])("treats a planted field on the %s as a miss", (_label, envelope) => {
    const dir = tempDir();
    const key = cacheKey("p".repeat(64), "v1", "c");
    writeFileSync(join(dir, `${key}.json`), JSON.stringify(envelope), "utf8");

    const store = createFileCacheStore(dir);
    const hit = store.get(key);
    expect(hit).toBeUndefined();
    // Nothing from a rejected record can reach the in-memory map.
    expect(JSON.stringify(hit ?? {})).not.toContain("password=EXAMPLE");
  });
});

describe("createFileCacheStore (part 8)", () => {
  it("treats unsupported engine ids in cache as a miss", () => {
    const dir = tempDir();
    const key = cacheKey("u".repeat(64), "v1", "c");
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({
        schemaVersion: 3,
        findings: [{ ...finding, engines: ["untrusted-source"] }],
      }),
      "utf8",
    );

    expect(createFileCacheStore(dir).get(key)).toBeUndefined();
  });
  it("treats unsupported rule ids in cache as a miss", () => {
    const dir = tempDir();
    const key = cacheKey("r".repeat(64), "v1", "c");
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({
        schemaVersion: 3,
        findings: [{ ...finding, ruleId: "third-party-rule" }],
      }),
      "utf8",
    );

    expect(createFileCacheStore(dir).get(key)).toBeUndefined();
  });
});

describe("createFileCacheStore (part 9)", () => {
  it("tightens an existing cache directory to mode 0700 on flush", async () => {
    const dir = join(tempDir(), "cache");
    mkdirSync(dir);
    chmodSync(dir, 0o755);
    const key = cacheKey("d".repeat(64), "v1", "c");
    const store = createFileCacheStore(dir);
    store.set(key, { findings: [finding] });
    await store.flush();

    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
  it("writes cache files with mode 0600 and a protective .gitignore", async () => {
    const dir = join(tempDir(), "cache");
    const key = cacheKey("m".repeat(64), "v1", "c");
    const store = createFileCacheStore(dir);
    store.set(key, { findings: [finding] });
    await store.flush();

    const file = join(dir, `${key}.json`);

    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("*\n");

    const envelope = JSON.parse(readFileSync(file, "utf8")) as {
      schemaVersion: number;
      findings: Finding[];
    };
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(envelope.schemaVersion).toBe(4);
    expect(envelope.findings).toEqual([finding]);
  });
});

describe("createFileCacheStore (part 10)", () => {
  it("uses independent exclusive temp files for concurrent same-key writers", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const key = cacheKey("q".repeat(64), "v1", "c");
    const first = createFileCacheStore(dir);
    const second = createFileCacheStore(dir);
    first.set(key, { findings: [finding] });
    second.set(key, { findings: [] });

    try {
      const results = await Promise.allSettled([first.flush(), second.flush()]);
      expect(results.every((result) => result.status === "fulfilled")).toBe(true);
      const findings = createFileCacheStore(dir).get(key)?.findings;
      expect([[], [finding]]).toContainEqual(findings);
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("createFileCacheStore (part 11)", () => {
  it("never writes through a pre-created symlink at the target or the legacy tmp name", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const sentinel = join(root, "sentinel.txt");
    writeFileSync(sentinel, "external");
    const key = cacheKey("l".repeat(64), "v1", "c");
    mkdirSync(dir, { recursive: true });
    symlinkSync(sentinel, join(dir, `${key}.json`));
    symlinkSync(sentinel, join(dir, `${key}.json.${String(process.pid)}.tmp`));
    const store = createFileCacheStore(dir);
    store.set(key, { findings: [finding] });
    try {
      await store.flush();

      expect(readFileSync(sentinel, "utf8")).toBe("external");
      expect(createFileCacheStore(dir).get(key)?.findings).toEqual([finding]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("createFileCacheStore (part 12)", () => {
  it("keeps concurrent same-key writers whole across 16 rounds", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    try {
      const rounds = Array.from({ length: 16 }, (_, round) => round);
      await forEachSequential(rounds, async (round) => {
        const key = cacheKey(String(round).repeat(64).slice(0, 64), "v1", "c");
        const first = createFileCacheStore(dir);
        const second = createFileCacheStore(dir);
        first.set(key, { findings: [finding] });
        second.set(key, { findings: [] });

        const results = await Promise.allSettled([first.flush(), second.flush()]);

        expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
        expect([[], [finding]]).toContainEqual(createFileCacheStore(dir).get(key)?.findings);
      });
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("createFileCacheStore (part 13)", () => {
  it("removes only its own temp file when the final rename fails", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const key = cacheKey("r".repeat(64), "v1", "c");
    const store = createFileCacheStore(dir);
    store.set(key, { findings: [] });
    try {
      mkdirSync(dir, { recursive: true });
      mkdirSync(join(dir, `${key}.json`));

      await expect(store.flush()).rejects.toThrow();
      expect(readdirSync(dir).toSorted()).toEqual([".gitignore", `${key}.json`].toSorted());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("treats a corrupt cache file as a miss", async () => {
    const dir = join(tempDir(), "cache");
    const key = cacheKey("z".repeat(64), "v1", "c");
    const store = createFileCacheStore(dir);
    store.set(key, { findings: [finding] });
    await store.flush();
    writeFileSync(join(dir, `${key}.json`), "not json {{{", "utf8");

    const fresh = createFileCacheStore(dir);
    expect(fresh.get(key)).toBeUndefined();
  });
});

describe("createFileCacheStore (part 14)", () => {
  it("treats an unknown schema version as a miss", async () => {
    const dir = join(tempDir(), "cache");
    const key = cacheKey("y".repeat(64), "v1", "c");
    const store = createFileCacheStore(dir);
    store.set(key, { findings: [finding] });
    await store.flush();
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({ schemaVersion: 999, findings: [finding] }),
      "utf8",
    );

    const fresh = createFileCacheStore(dir);
    expect(fresh.get(key)).toBeUndefined();
  });
  it("accumulates multiple keys across one flush", async () => {
    const dir = join(tempDir(), "cache");
    const keyA = cacheKey("1".repeat(64), "v1", "c");
    const keyB = cacheKey("2".repeat(64), "v1", "c");
    const store = createFileCacheStore(dir);
    store.set(keyA, { findings: [finding] });
    store.set(keyB, { findings: [] });
    await store.flush();

    const fresh = createFileCacheStore(dir);
    expect(fresh.get(keyA)).toEqual({ findings: [finding] });
    expect(fresh.get(keyB)).toEqual({ findings: [] });
  });
});

const findingPatches: readonly (readonly [string, Record<string, unknown>])[] = [
  ["unknown kind", { kind: "made-up" }],
  ["unknown confidence", { confidence: "ultra" }],
  ["unknown severity", { severity: "critical" }],
  ["inverted span", { span: { startLine: 9, endLine: 2 } }],
  ["zero startLine", { span: { startLine: 0, endLine: 3 } }],
  ["fractional span", { span: { startLine: 1.5, endLine: 3 } }],
  ["empty paths", { paths: [] }],
  ["empty detectors", { detectors: [] }],
  ["non-string path", { paths: ["a.ts", 3] }],
  ["non-string detectorVersion", { detectorVersion: 7 }],
  ["control-char detectorVersion", { detectorVersion: "oss@1\nforge" }],
  ["overlong detectorVersion", { detectorVersion: "v".repeat(129) }],
  ["non-token detector id", { detectors: ["oss;drop"] }],
  ["non-string excerpt", { excerpt: null }],
  ["non-string id", { id: 1 }],
];

const invalidFindingTest = (): void => {
  it.each(findingPatches)("treats a finding with %s as a miss", (_label, patch) => {
    const dir = tempDir();
    const key = cacheKey("f".repeat(64), "v1", "c");
    writeFileSync(
      join(dir, `${key}.json`),
      JSON.stringify({
        schemaVersion: 4,
        findings: [{ ...finding, ...patch }],
      }),
      "utf8",
    );

    expect(createFileCacheStore(dir).get(key)).toBeUndefined();
  });
};

describe("createFileCacheStore (part 15)", () => {
  invalidFindingTest();
});

it("does not create a file through a dangling cache ignore link", async () => {
  const dir = tempDir();
  const target = join(dir, "absent");
  symlinkSync(target, join(dir, ".gitignore"));
  const store = createFileCacheStore(dir);
  store.set(cacheKey("m".repeat(64), "v1", "c"), { findings: [finding] });
  await store.flush();
  expect(readdirSync(dir)).not.toContain("absent");
});

it("replays only safe warning codes across cache instances", async () => {
  const dir = tempDir();
  const scan = vi.fn<Detector["scan"]>().mockResolvedValue({
    status: "ok",
    findings: [],
    diagnostics: [{ code: "oss-gitleaks-incomplete", message: "private" }],
  });
  const first = await runScan(retryConfig, retryDeps(dir, scan));
  const second = await runScan(retryConfig, retryDeps(dir, scan));
  expect(scan).toHaveBeenCalledTimes(1);
  expect(first.diagnostics).toHaveLength(1);
  expect(second.diagnostics).toEqual(first.diagnostics);
  expect(JSON.stringify(second.diagnostics)).not.toContain("private");
});
