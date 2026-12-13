import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  CustomDetectorSpec,
  Detector,
  ResolvedScanConfig,
  ScanDeps,
} from "@codescan/core";
import { runScan } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { buildRequestFingerprint } from "../request-fingerprint.js";
import type { ResolvedInput } from "../scan-input.js";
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
} from "../test-utils/central-history.fixture.js";
import type { BuiltDetectors } from "../wire-detectors.js";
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
