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

import { describe, expect, it } from "vitest";

import type { ScanConfig, ScanDeps } from "../application/scan-orchestrator.js";
import { runScan } from "../application/scan-orchestrator.js";
import type { Finding } from "../domain/finding.js";
import { sha256Hex } from "../domain/sha256.js";
import { cacheKey, createFileCacheStore } from "./cache.adapter.js";
import {
  createFilePiGateDecisionStore,
  piGateDecisionKey,
} from "./pi-gate-cache.adapter.js";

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

const tempDir = (): string =>
  mkdtempSync(join(tmpdir(), "code-scanner-cache-test-"));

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

const retryDeps = (dir: string, state: { calls: number }): ScanDeps => ({
  detectors: [
    {
      id: "oss",
      version: "oss@test",
      scan: () => {
        state.calls += 1;
        return Promise.resolve(
          state.calls === 1
            ? { status: "error", code: "temporary-failure" }
            : { status: "ok", findings: [] },
        );
      },
    },
  ],
  discovery: {
    list: () =>
      Promise.resolve([
        { path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 },
      ]),
  },
  fileSource: {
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
  },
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
    const state = { calls: 0 };
    try {
      const first = await runScan(retryConfig, retryDeps(dir, state));
      expect(first.coverage.oss.checked).toBe(1);
      expect(state.calls).toBe(2);
      const second = await runScan(retryConfig, retryDeps(dir, state));
      expect(second.coverage.oss.checked).toBe(1);
      expect(state.calls).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  it("reads entries without engine or rule provenance as unknown", () => {
    const dir = tempDir();
    const key = cacheKey("l".repeat(64), "v1", "c");
    const { engines: _engines, ruleId: _ruleId, ...legacyFinding } = finding;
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

  it("does not hydrate an old v1/v2 entry under either cache digest", () => {
    const [sha, detectorVersion, configHash] = [
      "n".repeat(64),
      "oss@1.0.0",
      "normalization-v1-config",
    ] as const;
    const previousDigest = sha256Hex(
      JSON.stringify([sha, detectorVersion, configHash]),
    );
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

  it("round-trips a current-version clean empty result", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const key = cacheKey("e".repeat(64), "oss@1.0.0", "cfg-clean");
    const first = createFileCacheStore(dir);
    try {
      first.set(key, { findings: [] });
      await first.flush();

      const envelope = JSON.parse(
        readFileSync(join(dir, `${key}.json`), "utf8"),
      ) as {
        schemaVersion: number;
        findings: readonly Finding[];
      };
      expect(envelope).toEqual({ schemaVersion: 4, findings: [] });
      expect(createFileCacheStore(dir).get(key)).toEqual({ findings: [] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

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

  // The envelope is untrusted: an allowlisted schema leaves no slot for
  // a foreign field to ride a cache entry into run events or the report.
  it.each<[string, Record<string, unknown>]>([
    [
      "envelope",
      { schemaVersion: 4, findings: [], rawState: "password=EXAMPLE" },
    ],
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

    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("*\n");

    const envelope = JSON.parse(readFileSync(file, "utf8")) as {
      schemaVersion: number;
      findings: Finding[];
    };
    expect(envelope.schemaVersion).toBe(4);
    expect(envelope.findings).toEqual([finding]);
  });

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
      expect(results.every((result) => result.status === "fulfilled")).toBe(
        true,
      );
      const findings = createFileCacheStore(dir).get(key)?.findings;
      expect([[], [finding]]).toContainEqual(findings);
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual(
        [],
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("never writes through a pre-created symlink at the target or the legacy tmp name", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const sentinel = join(root, "sentinel.txt");
    writeFileSync(sentinel, "external");
    const key = cacheKey("l".repeat(64), "v1", "c");
    mkdirSync(dir, { recursive: true });
    symlinkSync(sentinel, join(dir, `${key}.json`));
    symlinkSync(sentinel, join(dir, `${key}.json.${process.pid}.tmp`));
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

  it("keeps concurrent same-key writers whole across 16 rounds", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    try {
      for (let round = 0; round < 16; round += 1) {
        const key = cacheKey(String(round).repeat(64).slice(0, 64), "v1", "c");
        const first = createFileCacheStore(dir);
        const second = createFileCacheStore(dir);
        first.set(key, { findings: [finding] });
        second.set(key, { findings: [] });

        const results = await Promise.allSettled([
          first.flush(),
          second.flush(),
        ]);

        expect(results.map((result) => result.status)).toEqual([
          "fulfilled",
          "fulfilled",
        ]);
        expect([[], [finding]]).toContainEqual(
          createFileCacheStore(dir).get(key)?.findings,
        );
      }
      expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual(
        [],
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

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
      expect(readdirSync(dir).sort()).toEqual(
        [".gitignore", `${key}.json`].sort(),
      );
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

  // The disk envelope is untrusted — a finding whose fields do not
  // match the domain enums/ranges must read as a miss, never reach fusion.
  it.each([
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
  ])("treats a finding with %s as a miss", (_label, patch) => {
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
});

describe("piGateDecisionKey", () => {
  const gate = {
    url: "http://127.0.0.1:8080",
    model: "kev-latest",
    threshold: 0.2,
    timeoutMs: 30_000,
    modelRevision: "rev-1",
    routeFingerprint: "route-1",
  };
  const baseInput = {
    sha256: "a".repeat(64),
    gate,
    version: "pi-gate@1:v2",
  };
  const base = piGateDecisionKey(
    baseInput.sha256,
    baseInput.gate,
    baseInput.version,
  );

  it("is a deterministic 64-char hex digest", () => {
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(piGateDecisionKey("a".repeat(64), gate, "pi-gate@1:v2")).toBe(base);
  });

  it.each<[string, Partial<typeof baseInput>]>([
    ["content sha", { sha256: "b".repeat(64) }],
    ["url", { gate: { ...gate, url: "http://127.0.0.1:9090" } }],
    ["model", { gate: { ...gate, model: "kev-next" } }],
    ["threshold", { gate: { ...gate, threshold: 0.25 } }],
    ["timeout", { gate: { ...gate, timeoutMs: 5000 } }],
    ["model revision", { gate: { ...gate, modelRevision: "rev-2" } }],
    ["route fingerprint", { gate: { ...gate, routeFingerprint: "route-2" } }],
    ["adapter version", { version: "pi-gate@1:v3" }],
  ])("differs when the %s differs", (_label, patch) => {
    const input = { ...baseInput, ...patch };
    expect(piGateDecisionKey(input.sha256, input.gate, input.version)).not.toBe(
      base,
    );
  });
});

describe("createFilePiGateDecisionStore", () => {
  const gate = { threshold: 0.2, url: "http://127.0.0.1:8080" };
  const key = piGateDecisionKey("d".repeat(64), gate, "pi-gate@1:v2");

  it("serves a set score from memory before flush", () => {
    const store = createFilePiGateDecisionStore(join(tempDir(), "cache"));
    store.set(key, 0.42);
    expect(store.get(key)).toBeCloseTo(0.42);
  });

  it("round-trips a score to a fresh store after flush", async () => {
    const dir = join(tempDir(), "cache");
    const first = createFilePiGateDecisionStore(dir);
    first.set(key, 0.07);
    await first.flush();

    expect(createFilePiGateDecisionStore(dir).get(key)).toBeCloseTo(0.07);
  });

  it("writes decisions under the pi-gate namespace, not the findings one", async () => {
    const root = tempDir();
    const dir = join(root, "cache");
    const store = createFilePiGateDecisionStore(dir);
    store.set(key, 0.5);
    await store.flush();

    expect(statSync(join(dir, "pi-gate", `${key}.json`)).isFile()).toBe(true);
    // A findings store reading the same key space must not see a decision.
    expect(createFileCacheStore(dir).get(key)).toBeUndefined();
  });

  it.each([
    ["broken JSON", "{not json"],
    ["a findings envelope", JSON.stringify({ schemaVersion: 4, findings: [] })],
    [
      "a foreign schemaVersion",
      JSON.stringify({ schemaVersion: 9, score: 0.4 }),
    ],
    ["an out-of-range score", JSON.stringify({ schemaVersion: 1, score: 1.5 })],
    ["a non-number score", JSON.stringify({ schemaVersion: 1, score: "low" })],
    [
      "a rider key",
      JSON.stringify({ schemaVersion: 1, score: 0.4, extra: true }),
    ],
  ])("treats %s as a miss", (_label, contents) => {
    const dir = join(tempDir(), "cache");
    mkdirSync(join(dir, "pi-gate"), { recursive: true });
    writeFileSync(join(dir, "pi-gate", `${key}.json`), contents, "utf8");

    expect(createFilePiGateDecisionStore(dir).get(key)).toBeUndefined();
  });

  it("creates nothing on an empty flush", async () => {
    const dir = join(tempDir(), "cache");
    await createFilePiGateDecisionStore(dir).flush();
    expect(() => statSync(join(dir, "pi-gate"))).toThrow();
  });
});
