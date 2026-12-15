import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CustomDetectorSpec, Detector, ResolvedScanConfig, ScanDeps } from "@codescan/core";
import { runScan } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { buildRequestFingerprint } from "../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../scan-command/scan-input.js";
import { createStateCell, requireCell, setCell } from "../scan-command/state-cell.js";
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
import { combineRunHistory, openRunHistory } from "./history.js";
import { beginCentralRun } from "./run.js";

const SENTINEL = "CODESCAN_REVEAL_SECRET_SENTINEL_7bfc";

describe("central and report histories", () => {
  it("aborts on a stop request without treating the lease as lost", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stop-"));
    const path = join(root, "history.db");
    const store = openHistory(path);
    const controller = new AbortController();
    const central = beginCentralRun(store, controller, "stop-scan");
    await caseStep0001({ central, store, controller, root });
  });

  it("stores metadata-only excerpts in both databases for a reveal run", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-history-"));
    const centralPath = join(root, "central.db");
    await splitStep0013(root, centralPath);
  });

  it("hashes only active environment values into the safe request fingerprint", () => {
    const initial = fingerprint(activeEnv);
    expect(initial.request.detectors).toContain(`oss@0.1.0+gl:${GITLEAKS_DIGEST}`);
    const serialized = JSON.stringify(initial.request);
    Object.values(activeEnv).forEach((value) => {
      {
        expect(serialized).not.toContain(value);
      }
    });
    splitStep0015(serialized, initial);
  });

  it("records unknown Pi revision separately from model and route identity", () => {
    splitStep0017();
  });

  splitStep0014();
});

function caseSetup0017(path: string): {
  path: string;
  absPath: string;
  sha256: string;
  sizeBytes: number;
  text: string;
} {
  return {
    path,
    absPath: `/repo/${path}`,
    sha256: "c".repeat(64),
    sizeBytes: 1,
    text: "x",
  };
}

function caseSetup0018(keys: MutableArray<string>): {
  get: (key: string) => undefined;
  set: () => undefined;
  flush: () => Promise<void>;
} {
  return {
    get: (key: string) => {
      keys.push(key);
      return undefined;
    },
    set: () => undefined,
    flush: () => Promise.resolve(),
  };
}

function caseSetup0019(agw: Detector, calls: MutableArray<string>): Detector {
  return {
    ...agw,
    scan: (input) => {
      calls.push(input.item.path);
      return agw.scan(input);
    },
  };
}

function caseSetup0020(
  context: Readonly<{
    readonly scanningDetector: Detector;
    readonly entries: { path: string; absPath: string; mode: number }[];
    readonly item: {
      path: string;
      absPath: string;
      sha256: string;
      sizeBytes: number;
      text: string;
    };
    readonly cache: {
      get: (key: string) => undefined;
      set: () => undefined;
      flush: () => Promise<void>;
    };
  }>,
): ScanDeps {
  const { scanningDetector, entries, item, cache } = context;
  return {
    detectors: [scanningDetector],
    discovery: { list: () => Promise.resolve(entries) },
    fileSource: { read: () => Promise.resolve({ ok: true, item }) },
    cache,
    now: () => 0,
    monotonicNow: () => 0,
  };
}

const caseConst0021: (configHash: string) => {
  targetDir: string;
  streams: string[];
  maxFileBytes: number;
  concurrency: { files: number; agw: number; pi: number; oss: number };
  reveal: boolean;
  cacheEnabled: boolean;
  configHash: string;
} = (configHash: string) => ({
  targetDir: "/repo",
  streams: ["agw"],
  maxFileBytes: 1_048_576,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: true,
  configHash,
});

function caseSetup0022(): import("../preflight/request-fingerprint.js").RequestFingerprint {
  return fingerprint({
    ...activeEnv,
    AGW_API_KEY: "CODESCAN_AGW_KEY_ROTATED",
  });
}

async function caseStep0023(
  context: Readonly<{
    readonly config: (configHash: string) => {
      targetDir: string;
      streams: string[];
      maxFileBytes: number;
      concurrency: { files: number; agw: number; pi: number; oss: number };
      reveal: boolean;
      cacheEnabled: boolean;
      configHash: string;
    };
    readonly first: import("../preflight/request-fingerprint.js").RequestFingerprint;
    readonly deps: ScanDeps;
    readonly rotated: import("../preflight/request-fingerprint.js").RequestFingerprint;
    readonly calls: MutableArray<string>;
    readonly path: "src/cache-key.ts";
    readonly keys: MutableArray<string>;
  }>,
): Promise<void> {
  const { config, first, deps, rotated, calls, path, keys } = context;
  await runScan(config(first.configHash), deps);
  await runScan(config(rotated.configHash), deps);
  expect(calls).toEqual([path, path]);
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe(keys[1]);
}

async function caseStep0001(
  context: Readonly<{
    readonly central: import("./run.js").CentralRun;
    readonly store: import("@codescan/history").HistoryStore;
    readonly controller: AbortController;
    readonly root: string;
  }>,
): Promise<void> {
  const { central, store, controller, root } = context;
  try {
    central.openScan({
      targetDir: "/repo",
      streams: ["oss"],
      configHash: "stop-fingerprint",
      reveal: false,
      total: 0,
      startedAt: 100,
      request,
    });
    expect(store.requestStop("stop-scan")).toBe(true);
    expect(() => central.assertOwned()).not.toThrow();
    expect(controller.signal.aborted).toBe(true);
    central.finish("stopped-manual", undefined);
  } finally {
    central.close();
    await rm(root, { recursive: true, force: true });
  }
}

interface SplitStep0001Context {
  readonly centralPath: string;
  readonly reportDir: string;
  readonly central: import("./run.js").CentralRun;
  readonly root: string;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { centralPath, reportDir, central, root } = splitContext;
  try {
    const centralRead = openHistory(centralPath);
    const localRead = openHistory(join(reportDir, "findings.db"));
    try {
      expect(centralRead.findings(central.scanId)[0]?.excerpt).toBe("…");
      expect(localRead.findings(central.scanId)[0]?.excerpt).toBe("…");
    } finally {
      localRead.close();
      centralRead.close();
    }
    await forEachSequential([centralPath, join(reportDir, "findings.db")], async (path) => {
      const sqlite = await readFile(path);
      const wal = await readFile(`${path}-wal`).catch(() => Buffer.alloc(0));
      expect(Buffer.concat([sqlite, wal]).includes(Buffer.from(SENTINEL))).toBe(false);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function splitStep0002(oss: Detector, ossOnly: ResolvedInput): void {
  const ossBuilt: BuiltDetectors = {
    detectors: [oss],
    close: () => Promise.resolve(),
  };
  const allOssTools = buildRequestFingerprint(ossOnly, ossBuilt, { env: {} });
  const explicitAllOssTools = buildRequestFingerprint(ossOnly, ossBuilt, {
    env: {},
    ossTools: ["gitleaks", "fio"],
  });
  const fioOnly = buildRequestFingerprint(ossOnly, ossBuilt, {
    env: {},
    ossTools: ["fio"],
  });
  expect(explicitAllOssTools.configHash).toBe(allOssTools.configHash);
  expect(fioOnly.configHash).not.toBe(allOssTools.configHash);
  expect(fioOnly.request.ossTools).toEqual(["fio"]);
}

function splitStep0003(
  central: import("./run.js").CentralRun,
  local: import("../scan-command/state-cell.js").StateCell<
    import("./history.js").RunHistory | undefined
  >,
): void {
  const history = combineRunHistory(central, requireCell(local));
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
}

function splitStep0004(): void {
  const ossOnly: ResolvedInput = {
    ...fingerprintResolved,
    config: {
      ...fingerprintResolved.config,
      streams: ["oss"],
      customDetectors: [],
    },
    customSpecs: [],
  };
  const oss = fingerprintBuilt.detectors.find((item) => item.id === "oss");
  if (oss === undefined) {
    throw new Error("OSS detector fixture missing");
  }
  splitStep0002(oss, ossOnly);
}

interface SplitStep0005Context {
  readonly local: import("../scan-command/state-cell.js").StateCell<
    import("./history.js").RunHistory | undefined
  >;
  readonly reportDir: string;
  readonly central: import("./run.js").CentralRun;
  readonly config: ResolvedScanConfig;
  readonly startedAt: number;
}
function splitStep0005(splitContext: SplitStep0005Context): void {
  const { local, reportDir, central, config, startedAt } = splitContext;
  setCell(
    local,
    openRunHistory(reportDir, {
      scanId: central.scanId,
      owner: central.owner,
      targetDir: "/repo",
      headSha: undefined,
      config,
      configHash: "safe-fingerprint",
      request,
      startedAt,
    }),
  );
  splitStep0003(central, local);
}

function splitStep0006(
  withoutAgwKey: Record<string, string>,
  initial: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
  expect(fingerprint({ ...withoutAgwKey, AGW_API_KEY: "" }).configHash).not.toBe(
    fingerprint(withoutAgwKey).configHash,
  );
  const changedSpec: CustomDetectorSpec = {
    ...customHttpSpec,
    endpoint: "https://codescan.invalid/changed",
  };
  expect(
    fingerprint(activeEnv, {
      ...fingerprintResolved,
      customSpecs: [changedSpec, customCommandSpec],
    }).configHash,
  ).not.toBe(initial.configHash);
  splitStep0004();
}

interface SplitStep0007Context {
  readonly central: import("./run.js").CentralRun;
  readonly startedAt: number;
  readonly local: import("../scan-command/state-cell.js").StateCell<
    import("./history.js").RunHistory | undefined
  >;
  readonly reportDir: string;
  readonly config: ResolvedScanConfig;
}
function splitStep0007(splitContext: SplitStep0007Context): void {
  const { central, startedAt, local, reportDir, config } = splitContext;
  central.openScan({
    targetDir: "/repo",
    streams: ["oss"],
    configHash: "safe-fingerprint",
    reveal: true,
    total: 1,
    startedAt,
    request,
  });
  splitStep0005({ local, reportDir, central, config, startedAt });
}

function splitStep0008(
  initial: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
  const reversedEnv = Object.fromEntries(Object.entries(activeEnv).reverse());
  expect(fingerprint(reversedEnv).configHash).toBe(initial.configHash);
  const withoutAgwKey = Object.fromEntries(
    Object.entries(activeEnv).filter(([name]) => name !== "AGW_API_KEY"),
  );
  splitStep0006(withoutAgwKey, initial);
}

interface SplitStep0009Context {
  readonly central: import("./run.js").CentralRun;
  readonly reportDir: string;
  readonly config: ResolvedScanConfig;
  readonly centralPath: string;
  readonly root: string;
}
async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { central, reportDir, config, centralPath, root } = splitContext;
  const startedAt = Date.now();
  const local = createStateCell<ReturnType<typeof openRunHistory> | undefined>(undefined);
  try {
    splitStep0007({ central, startedAt, local, reportDir, config });
  } finally {
    try {
      local.get()?.close();
    } finally {
      central.close();
    }
  }
  await splitStep0001({ centralPath, reportDir, central, root });
}

function splitStep0010(
  agwOnly: ResolvedInput,
  initial: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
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
  splitStep0008(initial);
}

function splitStep0011(
  initial: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
  expect(fingerprint({ ...activeEnv, UNUSED_SECRET: "unused-value" }).configHash).toBe(
    initial.configHash,
  );
  const agwOnly: ResolvedInput = {
    ...fingerprintResolved,
    config: {
      ...fingerprintResolved.config,
      streams: ["agw"],
      customDetectors: [],
    },
    customSpecs: [],
  };
  splitStep0010(agwOnly, initial);
}

function splitStep0012(
  initial: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
  Object.entries(activeEnv)
    .filter(([name]) => name !== "TYPESAFE_API_KEY")
    .forEach(([name, value]) => {
      expect(fingerprint({ ...activeEnv, [name]: `${value}-rotated` }).configHash).not.toBe(
        initial.configHash,
      );
    });
  expect(
    fingerprint({
      ...activeEnv,
      TYPESAFE_API_KEY: "unused-judge-rotation",
    }).configHash,
  ).toBe(initial.configHash);
  splitStep0011(initial);
}

async function splitStep0013(root: string, centralPath: string): Promise<void> {
  const reportDir = join(root, "report");
  const central = beginCentralRun(openHistory(centralPath), new AbortController());
  const config: ResolvedScanConfig = {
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
  };
  await splitStep0009({ central, reportDir, config, centralPath, root });
}

function splitStep0014(): void {
  it("uses the request fingerprint as the detector cache-key input", async () => {
    const path = "src/cache-key.ts";
    const item = caseSetup0017(path);
    const entries = [{ path, absPath: item.absPath, mode: 0o10_0644 }];
    const keys = createMutableArray<string>();
    const calls = createMutableArray<string>();
    const cache = caseSetup0018(keys);
    const agw = detector("agw", "agw@1.0.0");
    const scanningDetector = caseSetup0019(agw, calls);
    const deps = caseSetup0020({ scanningDetector, entries, item, cache });
    const config = caseConst0021;
    const first = fingerprint(activeEnv);
    const rotated = caseSetup0022();
    await caseStep0023({ config, first, deps, rotated, calls, path, keys });
  });
}

function splitStep0015(
  serialized: string,
  initial: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
  [
    "AGW_API_KEY",
    "AGW_USER_ID",
    "TEST_PI_API_KEY",
    "TYPESAFE_API_KEY",
    HTTP_HEADER_ENV,
    COMMAND_HEADER_ENV,
    "CODESCAN_DOMAIN_SENTINEL",
    "CODESCAN_ROSTER_SENTINEL",
  ].forEach((name) => {
    {
      expect(serialized).not.toContain(name);
    }
  });
  splitStep0012(initial);
}

function splitStep0016(
  piReviewProvenance: {
    readonly providerId: "gateway";
    readonly modelId: "model-a";
    readonly modelRevision: "unknown";
    readonly routeFingerprint: "fingerprint-1";
    readonly detectorVersion: "pi@0.5.0:model-a";
    readonly contractVersion: "pi-review-v1";
  },
  current: import("../preflight/request-fingerprint.js").RequestFingerprint,
): void {
  const identified = buildRequestFingerprint(
    fingerprintResolved,
    {
      ...fingerprintBuilt,
      detectors: fingerprintBuilt.detectors.map((item) =>
        item.id === "pi" ? { ...item, piReviewProvenance } : item,
      ),
    },
    { env: activeEnv },
  );
  expect(identified.configHash).not.toBe(current.configHash);
  expect(identified.request.piReviewProvenance).toEqual(piReviewProvenance);
  expect(JSON.stringify(identified.request)).not.toContain(activeEnv.TEST_PI_API_KEY);
}

function splitStep0017(): void {
  const current = fingerprint(activeEnv);
  expect(current.request.piReviewProvenance).toMatchObject({
    providerId: "unknown",
    modelId: "unknown",
    modelRevision: "unknown",
    routeFingerprint: "unknown",
  });
  const piReviewProvenance = {
    providerId: "gateway",
    modelId: "model-a",
    modelRevision: "unknown",
    routeFingerprint: "fingerprint-1",
    detectorVersion: "pi@0.5.0:model-a",
    contractVersion: "pi-review-v1",
  } as const;
  splitStep0016(piReviewProvenance, current);
}
