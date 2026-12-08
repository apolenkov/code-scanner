import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  CustomDetectorSpec,
  Detector,
  DetectorId,
  Finding,
  GroupCompleted,
  ResolvedScanConfig,
  ScanDeps,
} from "@codescan/core";
import { runScan } from "@codescan/core";
import type { HistoryStore, ScanRecord } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import { TEST_PI_PROVIDER } from "../pi/provider.fixture.js";
import { buildRequestFingerprint } from "../request-fingerprint.js";
import type { ResolvedInput } from "../scan-input.js";
import { storedResultsForScan } from "../ui/resume.js";
import type { BuiltDetectors } from "../wire-detectors.js";
import { combineRunHistory, openRunHistory } from "./history.js";
import { beginCentralRun, type RunHistorySummary } from "./run.js";

const SENTINEL = "CODESCAN_REVEAL_SECRET_SENTINEL_7bfc";

const findingsFor = (excerpt: string): readonly Finding[] => [
  {
    id: "finding-1234567890",
    paths: ["src/a.ts"],
    kind: "credential-secret",
    detectors: ["oss"],
    severity: "high",
    span: { startLine: 1, endLine: 1 },
    excerpt,
    confidence: "high",
    detectorVersion: "oss@0.1.0+gl:abcdef",
  },
];

const completedGroup = (excerpt: string): GroupCompleted => {
  const sha256 = "a".repeat(64);
  const findings = findingsFor(excerpt);
  const perStream = new Map<DetectorId, "checked" | "skipped" | "error">([
    ["oss", "checked"],
  ]);
  return {
    sha256,
    paths: ["src/a.ts"],
    scan: {
      group: {
        canonical: {
          path: "src/a.ts",
          absPath: "/repo/src/a.ts",
          mode: 0o10_0644,
          sha256,
          sizeBytes: Buffer.byteLength(excerpt),
        },
        members: [
          {
            path: "src/a.ts",
            absPath: "/repo/src/a.ts",
            mode: 0o10_0644,
            sha256,
            sizeBytes: Buffer.byteLength(excerpt),
          },
        ],
        paths: ["src/a.ts"],
      },
      findings,
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      perStream,
    },
    resumeKeys: [`${sha256}|oss`],
  };
};

const request = {
  v: 1,
  streams: ["oss"],
  judge: "off",
  maxFileBytes: 1_048_576,
  inputHashes: {
    internalDomains: "1".repeat(64),
    roster: "2".repeat(64),
    customSpecs: "3".repeat(64),
  },
  detectors: ["oss@0.1.0+gl:abcdef"],
} as const;

const HTTP_HEADER_ENV = "CODESCAN_HTTP_HEADER";
const COMMAND_HEADER_ENV = "CODESCAN_COMMAND_HEADER";
const GITLEAKS_DIGEST = "a".repeat(64);

const customHttpSpec: CustomDetectorSpec = {
  id: "custom-http",
  kind: "http",
  endpoint: "https://codescan.invalid/http",
  kindMap: { "*": "credential-secret" },
  headersEnv: { Authorization: HTTP_HEADER_ENV },
};
const customCommandSpec: CustomDetectorSpec = {
  id: "custom-command",
  kind: "command",
  command: "codescan-custom-command",
  args: [],
  headersEnv: { Authorization: COMMAND_HEADER_ENV },
};
const customSpecs: readonly CustomDetectorSpec[] = [
  customHttpSpec,
  customCommandSpec,
];

const fingerprintResolved: ResolvedInput = {
  config: {
    streams: ["agw", "pi", "oss", "custom-http", "custom-command"],
    maxFileBytes: 1_048_576,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: true,
    cacheDir: ".code-scanner-cache",
    reveal: false,
    noFail: false,
    allowCheckErrors: false,
    failOnSkip: false,
    piBatch: false,
    piProvider: TEST_PI_PROVIDER,
    customDetectors: customSpecs,
  },
  customSpecs,
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: ["CODESCAN_DOMAIN_SENTINEL"],
  roster: ["CODESCAN_ROSTER_SENTINEL"],
  inputNotices: [],
};

const detector = (id: Detector["id"], version: string): Detector => ({
  id,
  version,
  scan: () => Promise.resolve({ status: "ok", findings: [] }),
});

const fingerprintBuilt: BuiltDetectors = {
  detectors: [
    detector("agw", "agw@1.0.0"),
    detector("pi", "pi@1.0.0"),
    detector("oss", `oss@0.1.0+gl:${GITLEAKS_DIGEST}`),
    detector("custom-http", "custom-http@1.0.0"),
    detector("custom-command", "custom-command@1.0.0"),
  ],
  close: () => Promise.resolve(),
};

const activeEnv = {
  AGW_API_KEY: "CODESCAN_AGW_KEY_SENTINEL",
  AGW_USER_ID: "CODESCAN_AGW_USER_SENTINEL",
  TEST_PI_API_KEY: "CODESCAN_PI_KEY_SENTINEL",
  PATH: "/codescan/path-sentinel",
  HOME: "/codescan/home-sentinel",
  TYPESAFE_API_KEY: "CODESCAN_JEV_KEY_SENTINEL",
  [HTTP_HEADER_ENV]: "CODESCAN_HTTP_KEY_SENTINEL",
  [COMMAND_HEADER_ENV]: "CODESCAN_COMMAND_KEY_SENTINEL",
};

const fingerprint = (
  env: Readonly<Record<string, string | undefined>>,
  resolved: ResolvedInput = fingerprintResolved,
) => buildRequestFingerprint(resolved, fingerprintBuilt, { env });

describe("central and report histories", () => {
  it("persists actual Pi evidence and measured timings in scan history", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-summary-"));
    const path = join(root, "history.db");
    const summary: RunHistorySummary = {
      durationMs: 12,
      usage: {
        piCalls: 1,
        piAttempts: 1,
        piTokens: { input: 7, output: 3 },
      },
      counts: {
        files: 1,
        findings: 0,
        flagged: 0,
        clean: 1,
        skipped: 0,
        errors: 0,
      },
      pi: {
        piCoverage: {
          mode: "triage",
          threshold: 0.42,
          eligible: 1,
          selected: 1,
          checked: 1,
          notSelected: 0,
          errors: 0,
          technicalSkipped: 0,
          calls: 1,
        },
        piProvenance: {
          providerId: "gateway",
          modelId: "pi-model",
          modelRevision: "unknown",
          routeFingerprint: "route-9f4e",
          detectorVersion: "pi@1",
          contractVersion: "pi-review-v1",
        },
      },
      timings: { totalWallMs: 12, piCallMs: 3 },
    };
    const run = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "summary-scan",
    );
    try {
      run.openScan({
        targetDir: "/repo",
        streams: ["pi"],
        configHash: "summary-fingerprint",
        reveal: false,
        total: 1,
        startedAt: 100,
        request: { ...request, streams: ["pi"] },
      });
      run.finish("completed", summary);
    } finally {
      run.close();
    }

    const reader = openHistory(path);
    try {
      expect(reader.getScan("summary-scan")?.summary).toEqual(summary);
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("refuses legacy request-v1 clean results before reading stored results", () => {
    const oldV1Fingerprint =
      "3b43e7f977287bfee67e4b6fb077ce1221bc4188abc9939fe79de0b723bd7468";
    const current = fingerprint(activeEnv);
    const legacyScan: ScanRecord = {
      id: "legacy-v1-scan",
      targetDir: "/repo",
      headSha: "head",
      startedAt: 1,
      finishedAt: 2,
      status: "stopped-manual",
      streams: current.request.streams,
      configHash: oldV1Fingerprint,
      reveal: false,
      progressDone: 1,
      progressTotal: 1,
      summary: null,
      request: current.request,
      progress: undefined,
      streamState: undefined,
    };
    const cleanResults = new Map([[`${"a".repeat(64)}|oss`, { findings: [] }]]);
    const readStoredResults = vi.fn(() => cleanResults);
    const store = {
      storedResultsForStream: readStoredResults,
    } as unknown as HistoryStore;

    expect(() => storedResultsForScan(legacyScan, current, store)).toThrow(
      expect.objectContaining({ details: { reason: "config-hash" } }),
    );
    expect(readStoredResults).not.toHaveBeenCalled();
  });

  it("resumes an existing scan with the same scan id and a new run id", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-resume-"));
    const path = join(root, "history.db");
    const first = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "resume-scan",
    );
    let firstRunId: number;
    try {
      firstRunId = first.openScan({
        targetDir: "/repo",
        streams: ["oss"],
        configHash: "resume-fingerprint",
        reveal: false,
        total: 1,
        startedAt: 100,
        request,
      });
      first.finish("completed", undefined);
    } finally {
      first.close();
    }

    const resumed = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "resume-scan",
    );
    try {
      const resumedRunId = resumed.resumeScan({ startedAt: 200 });
      expect(resumed.scanId).toBe(first.scanId);
      expect(resumedRunId).not.toBe(firstRunId);
      resumed.finish("completed", undefined);
    } finally {
      resumed.close();
    }

    const reader = openHistory(path);
    try {
      expect(reader.getScan("resume-scan")?.status).toBe("completed");
      expect(reader.scanRuns("resume-scan").map((run) => run.id)).toEqual([
        firstRunId,
        expect.any(Number),
      ]);
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("recovers a scan whose run died with its lease", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-crash-"));
    const path = join(root, "history.db");
    // The dead writer's clock is pinned in the past, so its heartbeat is
    // already stale for the next owner — no waiting on the lease timeout.
    const deadStore = openHistory(path, { now: () => 1000 });
    const first = beginCentralRun(
      deadStore,
      new AbortController(),
      "crash-scan",
    );
    const firstRunId = first.openScan({
      targetDir: "/repo",
      streams: ["oss"],
      configHash: "crash-fingerprint",
      reveal: false,
      total: 2,
      startedAt: 100,
      request,
    });
    first.onGroupCompleted(completedGroup("committed excerpt"));
    // SIGKILL: the handle dies mid-run without finish or lease release.
    deadStore.close();

    const resumed = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "crash-scan",
    );
    try {
      const resumedRunId = resumed.resumeScan({ startedAt: 200 });
      expect(resumed.scanId).toBe(first.scanId);
      expect(resumedRunId).not.toBe(firstRunId);
      const sha256 = "b".repeat(64);
      resumed.onGroupCompleted({
        sha256,
        paths: ["src/b.ts"],
        scan: {
          group: {
            canonical: {
              path: "src/b.ts",
              absPath: "/repo/src/b.ts",
              mode: 0o10_0644,
              sha256,
              sizeBytes: 1,
            },
            members: [
              {
                path: "src/b.ts",
                absPath: "/repo/src/b.ts",
                mode: 0o10_0644,
                sha256,
                sizeBytes: 1,
              },
            ],
            paths: ["src/b.ts"],
          },
          findings: [],
          errorCode: undefined,
          diagnostics: [],
          usageByDetector: new Map(),
          piCalled: false,
          perStream: new Map([["oss", "checked"]]),
        },
        resumeKeys: [`${sha256}|oss`],
      });
      resumed.finish("completed", undefined);
    } finally {
      resumed.close();
    }

    const reader = openHistory(path);
    try {
      const runs = reader.scanRuns("crash-scan");
      expect(runs.map((run) => run.status)).toEqual(["failed", "completed"]);
      expect(runs[0]?.detail).toEqual({ interrupted: "owner-lease-stale" });
      // The committed group's key survived the crash — the orchestrator
      // skips it; only the unfinished group was re-emitted.
      expect(reader.completedKeys("crash-scan")).toEqual(
        new Set([`${"a".repeat(64)}|oss`, `${"b".repeat(64)}|oss`]),
      );
      expect(reader.findings("crash-scan")).toHaveLength(1);
      expect(reader.files("crash-scan")).toHaveLength(2);
      expect(reader.getScan("crash-scan")?.status).toBe("completed");
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("finishes stream runs without changing scan status and marks only completed coverage", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-"));
    const path = join(root, "history.db");
    const summary = (piCalls: number) => ({
      durationMs: 1,
      usage: {
        piCalls,
        piAttempts: piCalls,
        piTokens: { input: piCalls * 10, output: piCalls },
      },
      counts: {
        files: 1,
        findings: 1,
        flagged: 1,
        clean: 0,
        skipped: 0,
        errors: 0,
      },
    });
    const initial = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "stream-scan",
    );
    try {
      initial.openScan({
        targetDir: "/repo",
        streams: ["oss"],
        configHash: "stream-fingerprint",
        reveal: false,
        total: 0,
        startedAt: 100,
        request,
      });
      initial.onGroupCompleted(completedGroup("masked test value"));
      initial.finish("completed", summary(0));
    } finally {
      initial.close();
    }

    const added = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "stream-scan",
    );
    let completedRunId: number;
    try {
      completedRunId = added.openStreamRun({
        streamKey: "agw",
        detectorFp: "agw@1.0.0",
        inputFp: "agw-input-fingerprint",
        startedAt: 200,
      });
      added.mergeStreamSkipped("agw", ["src/a.ts"]);
      added.finish("completed", summary(7));
    } finally {
      added.close();
    }

    const stopped = beginCentralRun(
      openHistory(path),
      new AbortController(),
      "stream-scan",
    );
    try {
      stopped.openStreamRun({
        streamKey: "pi",
        detectorFp: "pi@1.0.0",
        inputFp: "pi-input-fingerprint",
        startedAt: 300,
      });
      stopped.finish("stopped-manual", undefined);
    } finally {
      stopped.close();
    }

    const reader = openHistory(path);
    try {
      expect(reader.getScan("stream-scan")).toMatchObject({
        status: "completed",
        streams: ["oss", "agw"],
        summary: { usage: summary(7).usage },
      });
      expect(reader.files("stream-scan")[0]?.streams.get("agw")).toBe(
        "skipped",
      );
      expect(reader.scanRuns("stream-scan")).toMatchObject([
        { kind: "scan", status: "completed" },
        {
          id: completedRunId,
          kind: "stream",
          status: "completed",
          detail: { usage: summary(7).usage },
        },
        { kind: "stream", status: "stopped-manual" },
      ]);
    } finally {
      reader.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("stores base detector ids in scan coverage and exact keys on stream runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-key-"));
    const path = join(root, "history.db");
    const cases = [
      { streamKey: "oss:fio", coverage: "oss" },
      { streamKey: "oss:gitleaks", coverage: "oss" },
      { streamKey: "oss:future", coverage: "oss:future" },
      { streamKey: "agw", coverage: "agw" },
      { streamKey: "custom-http", coverage: "custom-http" },
    ] as const;
    const startScan = (scanId: string, withExistingFile = false): void => {
      const run = beginCentralRun(
        openHistory(path),
        new AbortController(),
        scanId,
      );
      try {
        run.openScan({
          targetDir: "/repo",
          streams: [],
          configHash: "stream-key-fingerprint",
          reveal: false,
          total: 0,
          startedAt: 100,
          request: { ...request, streams: [] },
        });
        if (withExistingFile) {
          run.onGroupCompleted(completedGroup("masked existing finding"));
        }
        run.finish("completed", undefined);
      } finally {
        run.close();
      }
    };

    try {
      for (const [index, item] of cases.entries()) {
        const scanId = `stream-key-${index}`;
        startScan(scanId, item.streamKey === "oss:fio");
        const streamRun = beginCentralRun(
          openHistory(path),
          new AbortController(),
          scanId,
        );
        let runId: number;
        try {
          runId = streamRun.openStreamRun({
            streamKey: item.streamKey,
            detectorFp: `${item.streamKey}@1.0.0`,
            inputFp: `${item.streamKey}-input`,
            startedAt: 200,
          });
          if (item.streamKey === "oss:fio") {
            streamRun.mergeStreamSkipped("oss", ["src/a.ts"]);
          }
          streamRun.finish("completed", undefined);
        } finally {
          streamRun.close();
        }

        const reader = openHistory(path);
        try {
          expect(reader.getScan(scanId)?.streams).toEqual([item.coverage]);
          expect(reader.scanRuns(scanId)[1]).toMatchObject({
            id: runId,
            kind: "stream",
            streamKey: item.streamKey,
            status: "completed",
          });
          if (item.streamKey === "oss:fio") {
            expect(reader.files(scanId)[0]?.streams.get("oss")).toBe("skipped");
          }
        } finally {
          reader.close();
        }
      }

      startScan("stopped-oss-stream");
      const stopped = beginCentralRun(
        openHistory(path),
        new AbortController(),
        "stopped-oss-stream",
      );
      try {
        stopped.openStreamRun({
          streamKey: "oss:gitleaks",
          detectorFp: "gitleaks@1.0.0",
          inputFp: "gitleaks-input",
          startedAt: 300,
        });
        stopped.finish("stopped-manual", undefined);
      } finally {
        stopped.close();
      }
      const reader = openHistory(path);
      try {
        expect(reader.getScan("stopped-oss-stream")?.streams).toEqual([]);
        expect(reader.scanRuns("stopped-oss-stream")[1]).toMatchObject({
          kind: "stream",
          streamKey: "oss:gitleaks",
          status: "stopped-manual",
        });
      } finally {
        reader.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("aborts on a stop request without treating the lease as lost", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stop-"));
    const path = join(root, "history.db");
    const store = openHistory(path);
    const controller = new AbortController();
    const central = beginCentralRun(store, controller, "stop-scan");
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
  });

  it("stores metadata-only excerpts in both databases for a reveal run", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-history-"));
    const centralPath = join(root, "central.db");
    const reportDir = join(root, "report");
    const central = beginCentralRun(
      openHistory(centralPath),
      new AbortController(),
    );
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
    const startedAt = Date.now();
    let local: ReturnType<typeof openRunHistory> | undefined;
    try {
      central.openScan({
        targetDir: "/repo",
        streams: ["oss"],
        configHash: "safe-fingerprint",
        reveal: true,
        total: 1,
        startedAt,
        request,
      });
      local = openRunHistory(reportDir, {
        scanId: central.scanId,
        owner: central.owner,
        targetDir: "/repo",
        headSha: undefined,
        config,
        configHash: "safe-fingerprint",
        request,
        startedAt,
      });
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
    } finally {
      try {
        local?.close();
      } finally {
        central.close();
      }
    }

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
      for (const path of [centralPath, join(reportDir, "findings.db")]) {
        const sqlite = await readFile(path);
        const wal = await readFile(`${path}-wal`).catch(() => Buffer.alloc(0));
        expect(
          Buffer.concat([sqlite, wal]).includes(Buffer.from(SENTINEL)),
        ).toBe(false);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("hashes only active environment values into the safe request fingerprint", () => {
    const initial = fingerprint(activeEnv);
    expect(initial.request.detectors).toContain(
      `oss@0.1.0+gl:${GITLEAKS_DIGEST}`,
    );
    const serialized = JSON.stringify(initial.request);
    for (const value of Object.values(activeEnv)) {
      expect(serialized).not.toContain(value);
    }
    for (const name of [
      "AGW_API_KEY",
      "AGW_USER_ID",
      "TEST_PI_API_KEY",
      "TYPESAFE_API_KEY",
      HTTP_HEADER_ENV,
      COMMAND_HEADER_ENV,
      "CODESCAN_DOMAIN_SENTINEL",
      "CODESCAN_ROSTER_SENTINEL",
    ]) {
      expect(serialized).not.toContain(name);
    }

    for (const [name, value] of Object.entries(activeEnv)) {
      if (name === "TYPESAFE_API_KEY") continue;
      expect(
        fingerprint({ ...activeEnv, [name]: `${value}-rotated` }).configHash,
      ).not.toBe(initial.configHash);
    }
    expect(
      fingerprint({
        ...activeEnv,
        TYPESAFE_API_KEY: "unused-judge-rotation",
      }).configHash,
    ).toBe(initial.configHash);
    expect(
      fingerprint({ ...activeEnv, UNUSED_SECRET: "unused-value" }).configHash,
    ).toBe(initial.configHash);

    const agwOnly: ResolvedInput = {
      ...fingerprintResolved,
      config: {
        ...fingerprintResolved.config,
        streams: ["agw"],
        customDetectors: [],
      },
      customSpecs: [],
    };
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

    const reversedEnv = Object.fromEntries(Object.entries(activeEnv).reverse());
    expect(fingerprint(reversedEnv).configHash).toBe(initial.configHash);

    const withoutAgwKey = Object.fromEntries(
      Object.entries(activeEnv).filter(([name]) => name !== "AGW_API_KEY"),
    );
    expect(
      fingerprint({ ...withoutAgwKey, AGW_API_KEY: "" }).configHash,
    ).not.toBe(fingerprint(withoutAgwKey).configHash);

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
  });

  it("records unknown Pi revision separately from model and route identity", () => {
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
    expect(JSON.stringify(identified.request)).not.toContain(
      activeEnv.TEST_PI_API_KEY,
    );
  });

  it("uses the request fingerprint as the detector cache-key input", async () => {
    const path = "src/cache-key.ts";
    const item = {
      path,
      absPath: `/repo/${path}`,
      sha256: "c".repeat(64),
      sizeBytes: 1,
      text: "x",
    };
    const entries = [{ path, absPath: item.absPath, mode: 0o10_0644 }];
    const keys: string[] = [];
    const calls: string[] = [];
    const cache = {
      get: (key: string) => {
        keys.push(key);
        return undefined;
      },
      set: () => undefined,
      flush: () => Promise.resolve(),
    };
    const agw = detector("agw", "agw@1.0.0");
    const scanningDetector: Detector = {
      ...agw,
      scan: (input) => {
        calls.push(input.item.path);
        return agw.scan(input);
      },
    };
    const deps: ScanDeps = {
      detectors: [scanningDetector],
      discovery: { list: () => Promise.resolve(entries) },
      fileSource: { read: () => Promise.resolve({ ok: true, item }) },
      cache,
      now: () => 0,
      monotonicNow: () => 0,
    };
    const config = (configHash: string) => ({
      targetDir: "/repo",
      streams: ["agw"],
      maxFileBytes: 1_048_576,
      concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
      reveal: false,
      cacheEnabled: true,
      configHash,
    });
    const first = fingerprint(activeEnv);
    const rotated = fingerprint({
      ...activeEnv,
      AGW_API_KEY: "CODESCAN_AGW_KEY_ROTATED",
    });

    await runScan(config(first.configHash), deps);
    await runScan(config(rotated.configHash), deps);

    expect(calls).toEqual([path, path]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });
});
