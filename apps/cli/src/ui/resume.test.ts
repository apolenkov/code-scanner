import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OssTool } from "@codescan/core";
import type { StoredDetectorResult } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";
import { OSS_DETECTOR_VERSION } from "@codescan/detectors";
import type {
  HistoryStore,
  ScanRecord,
  ScanRequestSnapshot,
  ScanRunRecord,
} from "@codescan/history";
import { describe, expect, it, vi } from "vitest";

import type { Io } from "../io.js";
import { TEST_PI_PROVIDER } from "../pi/provider.fixture.js";
import type { RequestFingerprint } from "../request-fingerprint.js";
import { buildRequestFingerprint } from "../request-fingerprint.js";
import type { ResolvedInput } from "../scan-input.js";
import { resolveInput } from "../scan-input.js";
import { buildDetectors, detectorInput } from "../wire-detectors.js";
import {
  assertResumeFingerprint,
  coveredByScan,
  incompatibleResume,
  storedResultsForScan,
} from "./resume.js";
import {
  assertStreamRetryFingerprint,
  mismatch,
  storedResultsForStreamRetry,
} from "./stream-retry.js";

const request: ScanRequestSnapshot = {
  v: 1,
  streams: ["agw", "oss"],
  ossTools: ["fio"],
  judge: "off",
  maxFileBytes: 1024,
  inputHashes: {
    internalDomains: "domains-fp",
    roster: "roster-fp",
    customSpecs: "specs-fp",
  },
  detectors: ["oss@0.1.0", "agw@1.0.0"],
};

const scan = (overrides: Partial<ScanRecord> = {}): ScanRecord => ({
  id: "scan-1",
  targetDir: "/repo",
  headSha: "head",
  startedAt: 1000,
  finishedAt: 2000,
  status: "stopped-manual",
  streams: ["agw", "oss"],
  configHash: "config-fp",
  reveal: false,
  progressDone: 2,
  progressTotal: 5,
  summary: null,
  request,
  progress: undefined,
  streamState: undefined,
  ...overrides,
});

const fingerprint = (
  overrides: Partial<RequestFingerprint> = {},
): RequestFingerprint => ({
  configHash: "config-fp",
  // No gate → the two hashes are identical; a test that models a gated
  // build passes `configHashWithoutGate` explicitly.
  configHashWithoutGate: overrides.configHash ?? "config-fp",
  detectors: ["oss@0.1.0", "agw@1.0.0"],
  request,
  ...overrides,
});

const streamRun = (overrides: Partial<ScanRunRecord> = {}): ScanRunRecord => ({
  id: 4,
  scanId: "scan-1",
  kind: "stream",
  streamKey: "oss:gitleaks",
  detectorFp: "oss@0.1.0+gl:abc",
  inputFp: "stream-fp",
  status: "stopped-manual",
  startedAt: 3000,
  finishedAt: 4000,
  doneAtStart: 2,
  doneAtEnd: 3,
  detail: undefined,
  ...overrides,
});

const storeOf = (
  read: (
    scanId: string,
    streamKey: string,
    fingerprint: { inputFp: string; detectorFp?: string },
  ) => ReadonlyMap<string, StoredDetectorResult>,
): HistoryStore =>
  ({ storedResultsForStream: read }) as unknown as HistoryStore;

const withProvider = (input: ResolvedInput): ResolvedInput => ({
  ...input,
  config: { ...input.config, piProvider: TEST_PI_PROVIDER },
});

describe("dashboard resume fingerprints", () => {
  it("rejects resume keys from the previous OSS adapter version", () => {
    const readKeys = vi.fn(() => new Map());
    const current = fingerprint({
      detectors: [`${OSS_DETECTOR_VERSION}+gl:current`, "agw@1.0.0"],
    });

    expect(() =>
      storedResultsForScan(scan(), current, storeOf(readKeys)),
    ).toThrow(expect.objectContaining({ details: { reason: "detectors" } }));
    expect(readKeys).not.toHaveBeenCalled();
  });

  it("rejects resuming a historical Jev-judged scan", () => {
    const judgedRequest: ScanRequestSnapshot = {
      ...request,
      judge: "jev",
    };
    const judgedScan = scan({ request: judgedRequest });

    expect(() => assertResumeFingerprint(judgedScan, fingerprint())).toThrow(
      expect.objectContaining({ code: "judge-deferred" }),
    );
    expect(() => assertResumeFingerprint(judgedScan, fingerprint())).toThrow(
      /cannot be resumed/i,
    );
  });

  it("rejects reveal, legacy, config, and detector mismatches before reading keys", () => {
    const readKeys = vi.fn(() => new Map());
    const cases: readonly [ScanRecord, RequestFingerprint, string][] = [
      [scan({ reveal: true }), fingerprint(), "reveal-scan"],
      [scan({ request: undefined }), fingerprint(), "request-unavailable"],
      [scan(), fingerprint({ configHash: "changed" }), "config-hash"],
      [
        scan(),
        fingerprint({ detectors: ["agw@2.0.0", "oss@0.1.0"] }),
        "detectors",
      ],
    ];
    for (const [stored, current, reason] of cases) {
      expect(() =>
        storedResultsForScan(stored, current, storeOf(readKeys)),
      ).toThrow(expect.objectContaining({ details: { reason } }));
    }
    expect(readKeys).not.toHaveBeenCalled();
  });

  it("recomputes within the same scan when a Pi-snapshot request's fingerprint changed", () => {
    const piRequest: ScanRequestSnapshot = {
      ...request,
      piMode: "full",
      piTriageThreshold: 0.3,
    };
    const piScan = scan({ request: piRequest });
    const changed = fingerprint({
      configHash: "new-threshold",
      request: { ...piRequest, piTriageThreshold: 0.5 },
    });
    const read = vi.fn(() => new Map());
    const store = storeOf(read);

    expect(incompatibleResume(piScan, changed)).toBe(true);
    expect(
      incompatibleResume(piScan, fingerprint({ request: piRequest })),
    ).toBe(false);
    // A hash change the snapshots do not explain (older epoch, changed
    // inputs) is still rejected, not recomputed.
    expect(
      incompatibleResume(
        piScan,
        fingerprint({ configHash: "epoch-drift", request: piRequest }),
      ),
    ).toBe(false);
    expect(storedResultsForScan(piScan, changed, store).size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses a scan whose only drift is the pi +batch suffix, with a --no-pi-batch hint", () => {
    const oldRequest: ScanRequestSnapshot = {
      ...request,
      streams: ["pi", "agw"],
      piMode: "full",
      piTriageThreshold: 0.3,
      detectors: ["pi@0.7.0:m", "agw@1.0.0"],
    };
    const old = scan({ request: oldRequest, streams: ["pi", "agw"] });
    const batched = fingerprint({
      configHash: "batch-fp",
      detectors: ["pi@0.7.0:m+batch", "agw@1.0.0"],
      request: {
        ...oldRequest,
        detectors: ["pi@0.7.0:m+batch", "agw@1.0.0"],
      },
    });
    const read = vi.fn(() => new Map());

    // A pure mode switch is not a Pi-knob recompute: it refuses instead
    // of silently rebasing the scan's evidence contract.
    expect(incompatibleResume(old, batched)).toBe(false);
    expect(() => assertResumeFingerprint(old, batched)).toThrow(
      expect.objectContaining({ code: "resume-mismatch" }),
    );
    const refusalMessage = (() => {
      try {
        assertResumeFingerprint(old, batched);
      } catch (error) {
        return (error as Error).message;
      }
      throw new Error("expected the +batch refusal");
    })();
    // The hint is honest: there is no resume channel — only a new scan.
    expect(refusalMessage).toContain("--no-pi-batch");
    expect(refusalMessage).toContain("new scan");
    expect(refusalMessage).not.toContain("continue");
    expect(() => storedResultsForScan(old, batched, storeOf(read))).toThrow(
      /--no-pi-batch/,
    );
    expect(read).not.toHaveBeenCalled();

    // The explicit opt-out identity still resumes the stored scan.
    const legacy = fingerprint({
      detectors: oldRequest.detectors,
      request: oldRequest,
    });
    expect(assertResumeFingerprint(old, legacy)).toBe(oldRequest);

    // A batch jump stacked on other drift stays an ordinary Pi recompute.
    const mixed = fingerprint({
      configHash: "mixed",
      detectors: ["pi@0.7.0:m+batch", "agw@2.0.0"],
      request: {
        ...oldRequest,
        detectors: ["pi@0.7.0:m+batch", "agw@2.0.0"],
      },
    });
    expect(incompatibleResume(old, mixed)).toBe(true);
  });

  it("real chain: an opt-out run keeps the stored identity while the default build refuses with a hint", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-pibatch-"));
    const io: Io = {
      out: () => undefined,
      err: () => undefined,
      env: { TEST_PI_API_KEY: "sentinel-key", PATH: "/bin", HOME: "/home/x" },
      isTty: false,
    };
    try {
      const legacy = await resolveInput(
        { command: "scan", target: root, flags: { piBatch: false } },
        io,
      );
      const current = await resolveInput(
        { command: "scan", target: root, flags: {} },
        io,
      );
      if (typeof legacy === "number" || typeof current === "number") {
        throw new TypeError("expected a resolved input");
      }
      const builtLegacy = buildDetectors(
        detectorInput(withProvider(legacy), ["pi"], new Set(["a.ts"]), io.env),
      );
      const builtDefault = buildDetectors(
        detectorInput(withProvider(current), ["pi"], new Set(["a.ts"]), io.env),
      );
      try {
        expect(builtLegacy.detectors[0]?.version).not.toMatch(/\+batch/);
        expect(builtLegacy.detectors[0]?.batching).toBeUndefined();
        expect(builtDefault.detectors[0]?.version).toMatch(/\+batch$/);
        expect(builtDefault.detectors[0]?.batching).toBeDefined();

        const legacyFp = buildRequestFingerprint(legacy, builtLegacy, {
          env: io.env,
        });
        const defaultFp = buildRequestFingerprint(current, builtDefault, {
          env: io.env,
        });
        // A scan the pre-default binary recorded: the opt-out fingerprint
        // is byte-identical to what it would have written then.
        const oldScan = scan({
          streams: ["pi"],
          configHash: legacyFp.configHash,
          request: legacyFp.request,
        });
        expect(assertResumeFingerprint(oldScan, legacyFp)).toBe(
          oldScan.request,
        );
        expect(() => assertResumeFingerprint(oldScan, defaultFp)).toThrow(
          /--no-pi-batch/,
        );
      } finally {
        await builtLegacy.close();
        await builtDefault.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects resuming a scan recorded in the removed triage mode before reading results", () => {
    const readKeys = vi.fn(() => new Map());
    const triage = scan({ request: { ...request, piMode: "triage" } });

    expect(() =>
      storedResultsForScan(triage, fingerprint(), storeOf(readKeys)),
    ).toThrow(expect.objectContaining({ code: "triage-removed" }));
    expect(readKeys).not.toHaveBeenCalled();
  });

  it("rejects resuming a scan that ran the removed laya stream before reading results", () => {
    const readKeys = vi.fn(() => new Map());
    const withLaya = scan({
      request: { ...request, streams: ["agw", "laya"], piMode: "full" },
    });

    expect(() =>
      storedResultsForScan(withLaya, fingerprint(), storeOf(readKeys)),
    ).toThrow(expect.objectContaining({ code: "laya-removed" }));
    expect(readKeys).not.toHaveBeenCalled();
  });

  it("recomputes when the detector or model versions of a Pi-snapshot request changed", () => {
    const piRequest: ScanRequestSnapshot = { ...request, piMode: "full" };
    const piScan = scan({ request: piRequest });
    const changed = fingerprint({
      detectors: ["oss@0.1.0", "agw@2.0.0"],
      request: { ...piRequest, detectors: ["oss@0.1.0", "agw@2.0.0"] },
    });

    expect(incompatibleResume(piScan, changed)).toBe(true);
  });

  it("keeps rejecting requests without a Pi snapshot and unusable scans", () => {
    expect(incompatibleResume(scan(), fingerprint({ configHash: "x" }))).toBe(
      false,
    );
    expect(() =>
      incompatibleResume(
        scan({ reveal: true, request: { ...request, piMode: "full" } }),
        fingerprint({ configHash: "x" }),
      ),
    ).toThrow(expect.objectContaining({ code: "reveal-scan" }));
  });

  it("reads only original request stream keys, preserving OSS subsets", () => {
    const key = streamKeyOf("oss", ["fio"]);
    const readKeys = vi.fn(
      (_scanId: string, streamKey: string) =>
        new Map([[`done:${streamKey}`, { findings: [] }]]),
    );

    expect(
      new Set(
        storedResultsForScan(scan(), fingerprint(), storeOf(readKeys)).keys(),
      ),
    ).toEqual(new Set(["done:agw", `done:${key}`]));
    expect(readKeys.mock.calls.map(([, streamKey]) => streamKey)).toEqual([
      "agw",
      key,
    ]);
  });

  it("fences stored results with the current fingerprint of each detector", () => {
    const read = vi.fn(
      (
        _scanId: string,
        _streamKey: string,
        _fingerprint: { inputFp: string; detectorFp?: string },
      ) => new Map(),
    );
    const store = { storedResultsForStream: read } as unknown as HistoryStore;

    storedResultsForScan(scan(), fingerprint(), store);

    expect(read.mock.calls).toEqual([
      ["scan-1", "agw", { inputFp: "config-fp", detectorFp: "agw@1.0.0" }],
      ["scan-1", "oss:fio", { inputFp: "config-fp", detectorFp: "oss@0.1.0" }],
    ]);
  });

  const coverageCases: readonly {
    readonly baseline: readonly string[];
    readonly completed: readonly string[];
    readonly requested: string;
    readonly covered: boolean;
  }[] = [
    { baseline: ["oss"], completed: [], requested: "oss:fio", covered: true },
    { baseline: ["oss:fio"], completed: [], requested: "oss", covered: false },
    {
      baseline: [],
      completed: ["oss:fio"],
      requested: "oss:gitleaks",
      covered: false,
    },
    {
      baseline: [],
      completed: ["oss:fio", "oss:gitleaks"],
      requested: "oss",
      covered: true,
    },
    {
      baseline: ["oss:fio"],
      completed: [],
      requested: "oss:fio",
      covered: true,
    },
    { baseline: ["agw"], completed: [], requested: "pi", covered: false },
  ];
  it.each(coverageCases)(
    "computes OSS union coverage: $baseline + $completed => $requested",
    ({ baseline, completed, requested, covered }) => {
      const stored = scan({
        request: {
          ...request,
          streams: baseline.map((key) => (key.startsWith("oss") ? "oss" : key)),
          ...(baseline.includes("oss") ? {} : { ossTools: ["fio"] as const }),
        },
      });
      const runs = completed.map((streamKey, index) =>
        streamRun({
          id: index + 4,
          streamKey,
          status: "completed",
          finishedAt: 5000,
        }),
      );
      const detectorId = requested.startsWith("oss") ? "oss" : requested;
      const tools: readonly OssTool[] | undefined =
        requested === "oss:fio"
          ? ["fio"]
          : requested === "oss:gitleaks"
            ? ["gitleaks"]
            : undefined;

      expect(coveredByScan(stored, runs, detectorId, tools)).toBe(covered);
    },
  );

  it("refuses a pre-gate scan whose only drift is the default-on classifier gate", () => {
    // A scan recorded before the gate default hashes like the same
    // request computed gate-free — the default switch is the only drift.
    const old = scan({ configHash: "gate-free-fp" });
    const gated = fingerprint({
      configHash: "gated-fp",
      configHashWithoutGate: "gate-free-fp",
    });

    // A pure default jump is not a Pi-knob recompute: it refuses
    // instead of silently rebasing the scan's evidence contract.
    expect(incompatibleResume(old, gated)).toBe(false);
    expect(() => assertResumeFingerprint(old, gated)).toThrow(
      expect.objectContaining({ code: "resume-mismatch" }),
    );
    const refusalMessage = (() => {
      try {
        assertResumeFingerprint(old, gated);
      } catch (error) {
        return (error as Error).message;
      }
      throw new Error("expected the gate-default refusal");
    })();
    expect(refusalMessage).toContain("--no-pi-gate");
    expect(refusalMessage).toContain("new scan");
  });

  it("keeps the generic refusal when the drift is more than the gate default", () => {
    const old = scan({ configHash: "gate-free-fp" });
    const drifted = fingerprint({
      configHash: "gated-fp",
      configHashWithoutGate: "other-inputs",
    });

    expect(() => assertResumeFingerprint(old, drifted)).toThrow(
      expect.objectContaining({ code: "resume-mismatch" }),
    );
    expect(() => assertResumeFingerprint(old, drifted)).not.toThrow(
      /--no-pi-gate/,
    );
  });

  it("the +batch refusal names a new scan — there is no resume channel", () => {
    const hinted = mismatch("config-hash", "pi-batch");
    expect(hinted.code).toBe("resume-mismatch");
    expect(hinted.message).toContain("--no-pi-batch");
    expect(hinted.message).toContain("new scan");
    expect(hinted.message).not.toContain("continue");

    expect(mismatch("config-hash").message).not.toContain("--no-pi-batch");
  });

  it("refuses to reuse keys from a prior stream run with changed inputs or detector", () => {
    expect(() =>
      assertStreamRetryFingerprint([streamRun()], "oss:gitleaks", {
        streamKey: "oss:gitleaks",
        detectorFp: "oss@0.1.0+gl:changed",
        inputFp: "stream-fp",
      }),
    ).toThrow(expect.objectContaining({ code: "detector-fp-mismatch" }));
    // A stored `pi@…` retried as `pi@…+batch` is the default-jump
    // refusal — the same opt-out hint a resume refusal carries.
    expect(() =>
      assertStreamRetryFingerprint(
        [streamRun({ streamKey: "pi", detectorFp: "pi@0.7.0:m" })],
        "pi",
        {
          streamKey: "pi",
          detectorFp: "pi@0.7.0:m+batch",
          inputFp: "stream-fp",
        },
      ),
    ).toThrow(/--no-pi-batch/);
    expect(() =>
      assertStreamRetryFingerprint([streamRun()], "oss:gitleaks", {
        streamKey: "oss:gitleaks",
        detectorFp: "oss@0.1.0+gl:abc",
        inputFp: "changed",
      }),
    ).toThrow(expect.objectContaining({ code: "inputs-drift" }));
    expect(() =>
      assertStreamRetryFingerprint(
        [streamRun({ detectorFp: undefined, inputFp: undefined })],
        "oss:gitleaks",
        {
          streamKey: "oss:gitleaks",
          detectorFp: "oss@0.1.0+gl:abc",
          inputFp: "stream-fp",
        },
      ),
    ).toThrow(expect.objectContaining({ code: "resume-mismatch" }));
  });

  it("does not read interrupted stream results until both fingerprints match", () => {
    const readResults = vi.fn(() => new Map([["done", { findings: [] }]]));
    const fingerprint = {
      streamKey: "oss:gitleaks",
      detectorFp: "oss@0.1.0+gl:abc",
      inputFp: "changed",
    };

    expect(() =>
      storedResultsForStreamRetry(
        [streamRun()],
        "oss:gitleaks",
        fingerprint,
        readResults,
      ),
    ).toThrow(expect.objectContaining({ code: "inputs-drift" }));
    expect(readResults).not.toHaveBeenCalled();

    expect(
      storedResultsForStreamRetry(
        [streamRun()],
        "oss:gitleaks",
        { ...fingerprint, inputFp: "stream-fp" },
        readResults,
      ),
    ).toEqual(new Map([["done", { findings: [] }]]));
    expect(readResults).toHaveBeenCalledTimes(1);
  });
});
