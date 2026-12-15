import type { OssTool } from "@codescan/core";
import type { StoredDetectorResult } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";
import type {
  HistoryStore,
  ScanRecord,
  ScanRequestSnapshot,
  ScanRunRecord,
} from "@codescan/history";
import { expect, it, vi } from "vitest";

import type { Io } from "../../../exit-code/io.js";
import { TEST_PI_PROVIDER } from "../../../pi/provider.fixture.js";
import type { RequestFingerprint } from "../../../preflight/request-fingerprint.js";
import { buildRequestFingerprint } from "../../../preflight/request-fingerprint.js";
import type { ResolvedInput } from "../../../scan-command/scan-input.js";
import {
  assertStreamRetryFingerprint,
  storedResultsForStreamRetry,
} from "../../sse/stream-retry.js";
import {
  assertResumeFingerprint,
  coveredByScan,
  incompatibleResume,
  storedResultsForScan,
} from "../resume.js";

export const request: ScanRequestSnapshot = {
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

export const scan = (overrides: Partial<ScanRecord> = {}): ScanRecord => ({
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

export const fingerprint = (overrides: Partial<RequestFingerprint> = {}): RequestFingerprint => ({
  configHash: "config-fp",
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

export const storeOf = (
  read: (
    scanId: string,
    streamKey: string,
    fingerprint: { inputFp: string; detectorFp?: string },
  ) => ReadonlyMap<string, StoredDetectorResult>,
): HistoryStore => ({ storedResultsForStream: read }) as unknown as HistoryStore;

export const withProvider = (input: ResolvedInput): ResolvedInput => ({
  ...input,
  config: { ...input.config, piProvider: TEST_PI_PROVIDER },
});

const subsetToolsOf = (requested: string): readonly OssTool[] | undefined => {
  if (requested === "oss:fio") return ["fio"];
  if (requested === "oss:gitleaks") return ["gitleaks"];
  return undefined;
};

export function caseStep0012(): void {
  expect(() =>
    assertStreamRetryFingerprint([streamRun()], "oss:gitleaks", {
      streamKey: "oss:gitleaks",
      detectorFp: "oss@0.1.0+gl:changed",
      inputFp: "stream-fp",
    }),
  ).toThrow(expect.objectContaining({ code: "detector-fp-mismatch" }));
  expect(() =>
    assertStreamRetryFingerprint([streamRun({ streamKey: "pi", detectorFp: "pi@0.7.0:m" })], "pi", {
      streamKey: "pi",
      detectorFp: "pi@0.7.0:m+batch",
      inputFp: "stream-fp",
    }),
  ).toThrow(/--no-pi-batch/);
}

export function caseStep0013(): void {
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
}

export const caseConst0002: ScanRequestSnapshot = {
  ...request,
  piMode: "full",
  piTriageThreshold: 0.3,
};

export function caseSetup0003(piRequest: ScanRequestSnapshot): RequestFingerprint {
  return fingerprint({
    configHash: "new-threshold",
    request: { ...piRequest, piTriageThreshold: 0.5 },
  });
}

interface SplitStep0001Context {
  readonly builtLegacy: import("../../../stream-activity/wire-detectors.js").BuiltDetectors;
  readonly builtDefault: import("../../../stream-activity/wire-detectors.js").BuiltDetectors;
  readonly legacy: ResolvedInput;
  readonly io: Io;
  readonly current: ResolvedInput;
}

export async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { builtLegacy, builtDefault, legacy, io, current } = splitContext;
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
    expect(assertResumeFingerprint(oldScan, legacyFp)).toBe(oldScan.request);
    expect(() => assertResumeFingerprint(oldScan, defaultFp)).toThrow(/--no-pi-batch/);
  } finally {
    await builtLegacy.close();
    await builtDefault.close();
  }
}

interface SplitStep0002Context {
  readonly piScan: ScanRecord;
  readonly piRequest: ScanRequestSnapshot;
  readonly store: HistoryStore;
  readonly changed: RequestFingerprint;
  readonly read: import("vitest").Mock<
    () => Map<string, import("@codescan/core").StoredDetectorResult>
  >;
}

export function splitStep0002(splitContext: SplitStep0002Context): void {
  const { piScan, piRequest, store, changed, read } = splitContext;
  expect(() =>
    storedResultsForScan(
      piScan,
      fingerprint({ configHash: "epoch-drift", request: piRequest }),
      store,
    ),
  ).toThrow(
    expect.objectContaining({
      code: "resume-mismatch",
      details: { reason: "config-hash" },
    }),
  );
  expect(storedResultsForScan(piScan, changed, store).size).toBe(0);
  expect(read).not.toHaveBeenCalled();
}

interface SplitStep0004Context {
  readonly old: ScanRecord;
  readonly batched: RequestFingerprint;
  readonly read: import("vitest").Mock<
    () => Map<string, import("@codescan/core").StoredDetectorResult>
  >;
  readonly oldRequest: ScanRequestSnapshot;
}

export function splitStep0004(splitContext: SplitStep0004Context): void {
  const { old, batched, read, oldRequest } = splitContext;
  expect(() => storedResultsForScan(old, batched, storeOf(read))).toThrow(/--no-pi-batch/);
  expect(read).not.toHaveBeenCalled();
  const legacy = fingerprint({
    detectors: oldRequest.detectors,
    request: oldRequest,
  });
  expect(assertResumeFingerprint(old, legacy)).toBe(oldRequest);
  const mixed = fingerprint({
    configHash: "mixed",
    detectors: ["pi@0.7.0:m+batch", "agw@2.0.0"],
    request: {
      ...oldRequest,
      detectors: ["pi@0.7.0:m+batch", "agw@2.0.0"],
    },
  });
  expect(incompatibleResume(old, mixed)).toBe(true);
}

export interface SplitStep0005Context {
  readonly old: ScanRecord;
  readonly batched: RequestFingerprint;
  readonly read: import("vitest").Mock<
    () => Map<string, import("@codescan/core").StoredDetectorResult>
  >;
  readonly oldRequest: ScanRequestSnapshot;
}

export function splitStep0006(): void {
  const readKeys = vi.fn(() => new Map());
  const cases: readonly [ScanRecord, RequestFingerprint, string][] = [
    [scan({ reveal: true }), fingerprint(), "reveal-scan"],
    [scan({ request: undefined }), fingerprint(), "request-unavailable"],
    [scan(), fingerprint({ configHash: "changed" }), "config-hash"],
    [scan(), fingerprint({ detectors: ["agw@2.0.0", "oss@0.1.0"] }), "detectors"],
  ];
  cases.forEach(([stored, current, reason]) => {
    {
      expect(() => storedResultsForScan(stored, current, storeOf(readKeys))).toThrow(
        expect.objectContaining({ details: { reason } }),
      );
    }
  });
  expect(readKeys).not.toHaveBeenCalled();
}

interface SplitStep0008Context {
  readonly completed: readonly string[];
  readonly requested: string;
  readonly stored: ScanRecord;
  readonly covered: boolean;
}

export function splitStep0008(splitContext: SplitStep0008Context): void {
  const { completed, requested, stored, covered } = splitContext;
  const runs = completed.map((streamKey, index) =>
    streamRun({
      id: index + 4,
      streamKey,
      status: "completed",
      finishedAt: 5000,
    }),
  );
  const detectorId = requested.startsWith("oss") ? "oss" : requested;
  const tools = subsetToolsOf(requested);
  expect(coveredByScan({ scan: stored, runs: runs, detectorId: detectorId, ossTools: tools })).toBe(
    covered,
  );
}

function splitStep0010(
  readResults: import("vitest").Mock<() => Map<string, { findings: never[] }>>,
  fingerprint: { streamKey: string; detectorFp: string; inputFp: string },
): void {
  expect(readResults).not.toHaveBeenCalled();
  expect(
    storedResultsForStreamRetry({
      runs: [streamRun()],
      streamKey: "oss:gitleaks",
      current: { ...fingerprint, inputFp: "stream-fp" },
      readResults: readResults,
    }),
  ).toEqual(new Map([["done", { findings: [] }]]));
  expect(readResults).toHaveBeenCalledTimes(1);
}

export function splitStep0011(): void {
  it("does not read interrupted stream results until both fingerprints match", () => {
    const readResults = vi.fn(() => new Map([["done", { findings: [] }]]));
    const fingerprint = {
      streamKey: "oss:gitleaks",
      detectorFp: "oss@0.1.0+gl:abc",
      inputFp: "changed",
    };

    expect(() =>
      storedResultsForStreamRetry({
        runs: [streamRun()],
        streamKey: "oss:gitleaks",
        current: fingerprint,
        readResults: readResults,
      }),
    ).toThrow(expect.objectContaining({ code: "inputs-drift" }));
    splitStep0010(readResults, fingerprint);
  });
}

export function splitStep0014(): void {
  const judgedRequest: ScanRequestSnapshot = {
    ...request,
    judge: "jev",
  };
  const judgedScan = scan({ request: judgedRequest });
  expect(() => assertResumeFingerprint(judgedScan, fingerprint())).toThrow(
    expect.objectContaining({ code: "judge-deferred" }),
  );
  expect(() => assertResumeFingerprint(judgedScan, fingerprint())).toThrow(/cannot be resumed/i);
}

export function splitStep0015(): void {
  const key = streamKeyOf("oss", ["fio"]);
  const readKeys = vi.fn((...args: [string, string]) => {
    const [, streamKey] = args;
    return new Map([[`done:${streamKey}`, { findings: [] }]]);
  });
  expect(new Set(storedResultsForScan(scan(), fingerprint(), storeOf(readKeys)).keys())).toEqual(
    new Set(["done:agw", `done:${key}`]),
  );
  expect(readKeys.mock.calls.map(([, streamKey]) => streamKey)).toEqual(["agw", key]);
}

type SplitArray0001Type = readonly {
  readonly baseline: readonly string[];
  readonly completed: readonly string[];
  readonly requested: string;
  readonly covered: boolean;
}[];

function splitArray0001(): SplitArray0001Type {
  return [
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
}

type SplitArray0002Type = readonly {
  readonly baseline: readonly string[];
  readonly completed: readonly string[];
  readonly requested: string;
  readonly covered: boolean;
}[];

export function splitArray0002(): SplitArray0002Type {
  return [
    { baseline: ["oss"], completed: [], requested: "oss:fio", covered: true },
    { baseline: ["oss:fio"], completed: [], requested: "oss", covered: false },
    {
      baseline: [],
      completed: ["oss:fio"],
      requested: "oss:gitleaks",
      covered: false,
    },
    ...splitArray0001(),
  ];
}

type SplitObject0001Type = Pick<Io, "out" | "err" | "env" | "isTty">;

export function splitObject0001(): SplitObject0001Type {
  return {
    out: () => undefined,
    err: () => undefined,
    env: { TEST_PI_API_KEY: "sentinel-key", PATH: "/bin", HOME: "/home/x" },
    isTty: false,
  };
}
