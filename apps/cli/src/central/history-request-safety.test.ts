import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  CustomDetectorSpec,
  Detector,
  OssTool,
  PiReviewProvenance,
  ResolvedScanConfig,
  ScanConfig,
  ScanDeps,
} from "@codescan/core";
import { runScan } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { describe, expect, it } from "vitest";

import type { RequestFingerprint } from "../preflight/request-fingerprint.js";
import { buildRequestFingerprint } from "../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../scan-command/scan-input.js";
import type { BuiltDetectors } from "../stream-activity/wire-detectors.js";
import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import {
  activeEnv,
  COMMAND_HEADER_ENV,
  completedGroup,
  customCommandSpec,
  customHttpSpec,
  detector,
  fingerprint,
  fingerprintBuilt,
  fingerprintResolved,
  GITLEAKS_DIGEST,
  HTTP_HEADER_ENV,
  request,
} from "../test-utils/async-fixture/central-history.fixture.js";
import { createMutableArray, type MutableArray } from "../ui/lifecycle/mutable-collections.js";
import { combineRunHistory, openRunHistory, type RunHistory } from "./history.js";
import { beginCentralRun, type CentralRun } from "./run.js";

const SENTINEL = "CODESCAN_REVEAL_SECRET_SENTINEL_7bfc";

const SENSITIVE_ENVIRONMENT_NAMES = [
  "AGW_API_KEY",
  "AGW_USER_ID",
  "TEST_PI_API_KEY",
  "TYPESAFE_API_KEY",
  HTTP_HEADER_ENV,
  COMMAND_HEADER_ENV,
  "CODESCAN_DOMAIN_SENTINEL",
  "CODESCAN_ROSTER_SENTINEL",
] as const;

const PI_REVIEW_PROVENANCE: PiReviewProvenance = {
  providerId: "gateway",
  modelId: "model-a",
  modelRevision: "unknown",
  routeFingerprint: "fingerprint-1",
  detectorVersion: "pi@0.5.0:model-a",
  contractVersion: "pi-review-v1",
};

const initialFingerprint = fingerprint(activeEnv);

const streamOnlyInput = (stream: "agw" | "oss"): ResolvedInput => ({
  ...fingerprintResolved,
  config: {
    ...fingerprintResolved.config,
    streams: [stream],
    customDetectors: [],
  },
  customSpecs: [],
});

const openStopScan = (central: CentralRun): void => {
  central.openScan({
    targetDir: "/repo",
    streams: ["oss"],
    configHash: "stop-fingerprint",
    reveal: false,
    total: 0,
    startedAt: 100,
    request,
  });
};

interface RevealHistoryPaths {
  readonly centralPath: string;
  readonly localPath: string;
  readonly scanId: string;
}

interface RevealLocalHistoryOptions {
  readonly central: CentralRun;
  readonly reportDir: string;
  readonly config: ResolvedScanConfig;
  readonly startedAt: number;
}

const revealScanConfig = (root: string): ResolvedScanConfig => ({
  streams: ["oss"],
  maxFileBytes: 1_048_576,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  cacheEnabled: false,
  cacheDir: join(root, "cache"),
  reveal: true,
  noFail: false,
  allowCheckErrors: false,
  failOnSkip: false,
  piBatch: false,
  customDetectors: [],
});

const openRevealScan = (central: CentralRun, startedAt: number): void => {
  central.openScan({
    targetDir: "/repo",
    streams: ["oss"],
    configHash: "safe-fingerprint",
    reveal: true,
    total: 1,
    startedAt,
    request,
  });
};

const openRevealLocalHistory = ({
  central,
  reportDir,
  config,
  startedAt,
}: RevealLocalHistoryOptions): RunHistory =>
  openRunHistory(reportDir, {
    scanId: central.scanId,
    owner: central.owner,
    targetDir: "/repo",
    headSha: undefined,
    config,
    configHash: "safe-fingerprint",
    request,
    startedAt,
  });

const recordCompletedRevealHistory = (central: CentralRun, local: RunHistory): void => {
  const history = combineRunHistory(central, local);
  history.onGroupCompleted(completedGroup(SENTINEL));
  history.finish("completed", {
    durationMs: 12,
    usage: { piTokens: { input: 0, output: 0 }, piCalls: 0, piAttempts: 0 },
    counts: {
      files: 1,
      findings: 1,
      flagged: 1,
      clean: 0,
      skipped: 0,
      errors: 0,
    },
  });
};

const writeRevealHistory = (root: string): RevealHistoryPaths => {
  const centralPath = join(root, "central.db");
  const reportDir = join(root, "report");
  const central = beginCentralRun(openHistory(centralPath), new AbortController());
  try {
    const startedAt = Date.now();
    openRevealScan(central, startedAt);
    const local = openRevealLocalHistory({
      central,
      reportDir,
      config: revealScanConfig(root),
      startedAt,
    });
    try {
      recordCompletedRevealHistory(central, local);
    } finally {
      local.close();
    }
  } finally {
    central.close();
  }
  return {
    centralPath,
    localPath: join(reportDir, "findings.db"),
    scanId: central.scanId,
  };
};

const expectNoSentinelInDatabase = async (path: string): Promise<void> => {
  const sqlite = await readFile(path);
  const wal = await readFile(`${path}-wal`).catch(() => Buffer.alloc(0));
  expect(Buffer.concat([sqlite, wal]).includes(Buffer.from(SENTINEL))).toBe(false);
};

const expectMetadataOnlyExcerpts = async (paths: RevealHistoryPaths): Promise<void> => {
  const centralRead = openHistory(paths.centralPath);
  const localRead = openHistory(paths.localPath);
  try {
    expect(centralRead.findings(paths.scanId)[0]?.excerpt).toBe("…");
    expect(localRead.findings(paths.scanId)[0]?.excerpt).toBe("…");
  } finally {
    localRead.close();
    centralRead.close();
  }
  await forEachSequential([paths.centralPath, paths.localPath], expectNoSentinelInDatabase);
};

interface CacheItem {
  readonly path: string;
  readonly absPath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly text: string;
}

interface RecordingCache {
  readonly get: (key: string) => undefined;
  readonly set: () => undefined;
  readonly flush: () => Promise<void>;
}

interface ScanDepsFixtureOptions {
  readonly scanningDetector: Detector;
  readonly entries: { path: string; absPath: string; mode: number }[];
  readonly item: CacheItem;
  readonly cache: RecordingCache;
}

const cacheInputItem = (path: string): CacheItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "c".repeat(64),
  sizeBytes: 1,
  text: "x",
});

const keyRecordingCache = (keys: MutableArray<string>): RecordingCache => ({
  get: (key) => {
    keys.push(key);
    return undefined;
  },
  set: () => undefined,
  flush: () => Promise.resolve(),
});

const recordingDetector = (agw: Detector, calls: MutableArray<string>): Detector => ({
  ...agw,
  scan: (input) => {
    calls.push(input.item.path);
    return agw.scan(input);
  },
});

const scanDepsFor = ({
  scanningDetector,
  entries,
  item,
  cache,
}: ScanDepsFixtureOptions): ScanDeps => ({
  detectors: [scanningDetector],
  discovery: { list: () => Promise.resolve(entries) },
  fileSource: { read: () => Promise.resolve({ ok: true, item }) },
  cache,
  now: () => 0,
  monotonicNow: () => 0,
});

const agwScanConfig = (configHash: string): ScanConfig => ({
  targetDir: "/repo",
  streams: ["agw"],
  maxFileBytes: 1_048_576,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash,
});

const ossOnlyBuiltDetectors = (): BuiltDetectors => {
  const oss = fingerprintBuilt.detectors.find((item) => item.id === "oss");
  if (oss === undefined) {
    throw new Error("OSS detector fixture missing");
  }
  return {
    detectors: [oss],
    close: () => Promise.resolve(),
  };
};

const ossToolsFingerprint = (ossTools?: readonly OssTool[]): RequestFingerprint =>
  buildRequestFingerprint(
    streamOnlyInput("oss"),
    ossOnlyBuiltDetectors(),
    ossTools === undefined ? { env: {} } : { env: {}, ossTools },
  );

const fingerprintWithPiProvenance = (provenance: PiReviewProvenance): RequestFingerprint =>
  buildRequestFingerprint(
    fingerprintResolved,
    {
      ...fingerprintBuilt,
      detectors: fingerprintBuilt.detectors.map((item) =>
        item.id === "pi" ? { ...item, piReviewProvenance: provenance } : item,
      ),
    },
    { env: activeEnv },
  );

describe("central and report histories", () => {
  it("aborts on a stop request without treating the lease as lost", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stop-"));
    const path = join(root, "history.db");
    const store = openHistory(path);
    const controller = new AbortController();
    const central = beginCentralRun(store, controller, "stop-scan");
    try {
      openStopScan(central);
      expect(store.requestStop("stop-scan")).toBe(true);
      expect(() => {
        central.assertOwned();
      }).not.toThrow();
      expect(controller.signal.aborted).toBe(true);
      central.finish("stopped-manual", undefined);
    } finally {
      central.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stores metadata-only excerpts in both databases for a reveal run", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-history-"));
    try {
      const paths = writeRevealHistory(root);
      await expectMetadataOnlyExcerpts(paths);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("request environment fingerprint", () => {
  it("hashes only active environment values into the safe request fingerprint", () => {
    expect(initialFingerprint.request.detectors).toContain(`oss@0.1.0+gl:${GITLEAKS_DIGEST}`);
    const serialized = JSON.stringify(initialFingerprint.request);
    Object.values(activeEnv).forEach((value) => {
      expect(serialized).not.toContain(value);
    });
    SENSITIVE_ENVIRONMENT_NAMES.forEach((name) => {
      expect(serialized).not.toContain(name);
    });
  });

  it("changes the fingerprint when active environment values rotate", () => {
    Object.entries(activeEnv)
      .filter(([name]) => name !== "TYPESAFE_API_KEY")
      .forEach(([name, value]) => {
        expect(fingerprint({ ...activeEnv, [name]: `${value}-rotated` }).configHash).not.toBe(
          initialFingerprint.configHash,
        );
      });
  });
});

describe("inactive environment variables", () => {
  it("ignores the inactive judge key rotation", () => {
    expect(
      fingerprint({
        ...activeEnv,
        TYPESAFE_API_KEY: "unused-judge-rotation",
      }).configHash,
    ).toBe(initialFingerprint.configHash);
  });

  it("ignores an unknown environment variable", () => {
    expect(fingerprint({ ...activeEnv, UNUSED_SECRET: "unused-value" }).configHash).toBe(
      initialFingerprint.configHash,
    );
  });
});

describe("stream-scoped environment fingerprint", () => {
  it("ignores environment variables irrelevant to active streams", () => {
    const agwOnly = streamOnlyInput("agw");
    const agwOnlyFingerprint = fingerprint(activeEnv, agwOnly);
    expect(
      fingerprint(
        {
          ...activeEnv,
          TEST_PI_API_KEY: "unused-pi-rotation",
          PATH: "/unused/path-rotation",
          HOME: "/unused/home-rotation",
          TYPESAFE_API_KEY: "unused-judge-rotation",
          [HTTP_HEADER_ENV]: "unused-http-rotation",
          [COMMAND_HEADER_ENV]: "unused-command-rotation",
        },
        agwOnly,
      ).configHash,
    ).toBe(agwOnlyFingerprint.configHash);
  });
});

describe("environment order and empty values", () => {
  it("is independent of environment variable order", () => {
    const reversedEnv = Object.fromEntries(Object.entries(activeEnv).reverse());
    expect(fingerprint(reversedEnv).configHash).toBe(initialFingerprint.configHash);
  });

  it("treats an empty active key differently from a missing key", () => {
    const withoutAgwKey = Object.fromEntries(
      Object.entries(activeEnv).filter(([name]) => name !== "AGW_API_KEY"),
    );
    expect(fingerprint({ ...withoutAgwKey, AGW_API_KEY: "" }).configHash).not.toBe(
      fingerprint(withoutAgwKey).configHash,
    );
  });
});

describe("detector fingerprint inputs", () => {
  it("changes the fingerprint when custom detector specs change", () => {
    const changedSpec: CustomDetectorSpec = {
      ...customHttpSpec,
      endpoint: "https://codescan.invalid/changed",
    };
    expect(
      fingerprint(activeEnv, {
        ...fingerprintResolved,
        customSpecs: [changedSpec, customCommandSpec],
      }).configHash,
    ).not.toBe(initialFingerprint.configHash);
  });

  it("hashes an explicit OSS tools selection", () => {
    const allOssTools = ossToolsFingerprint();
    const explicitAllOssTools = ossToolsFingerprint(["gitleaks", "fio"]);
    const fioOnly = ossToolsFingerprint(["fio"]);
    expect(explicitAllOssTools.configHash).toBe(allOssTools.configHash);
    expect(fioOnly.configHash).not.toBe(allOssTools.configHash);
    expect(fioOnly.request.ossTools).toEqual(["fio"]);
  });
});

describe("pi review provenance fingerprint", () => {
  it("records unknown Pi revision separately from model and route identity", () => {
    const current = fingerprint(activeEnv);
    expect(current.request.piReviewProvenance).toMatchObject({
      providerId: "unknown",
      modelId: "unknown",
      modelRevision: "unknown",
      routeFingerprint: "unknown",
    });
    const identified = fingerprintWithPiProvenance(PI_REVIEW_PROVENANCE);
    expect(identified.configHash).not.toBe(current.configHash);
    expect(identified.request.piReviewProvenance).toEqual(PI_REVIEW_PROVENANCE);
    expect(JSON.stringify(identified.request)).not.toContain(activeEnv.TEST_PI_API_KEY);
  });
});

describe("detector cache key fingerprint", () => {
  it("uses the request fingerprint as the detector cache-key input", async () => {
    const path = "src/cache-key.ts";
    const item = cacheInputItem(path);
    const entries = [{ path, absPath: item.absPath, mode: 0o10_0644 }];
    const keys = createMutableArray<string>();
    const calls = createMutableArray<string>();
    const cache = keyRecordingCache(keys);
    const agw = detector("agw", "agw@1.0.0");
    const scanningDetector = recordingDetector(agw, calls);
    const deps = scanDepsFor({ scanningDetector, entries, item, cache });
    const first = fingerprint(activeEnv);
    const rotated = fingerprint({ ...activeEnv, AGW_API_KEY: "CODESCAN_AGW_KEY_ROTATED" });
    await runScan(agwScanConfig(first.configHash), deps);
    await runScan(agwScanConfig(rotated.configHash), deps);
    expect(calls).toEqual([path, path]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });
});
