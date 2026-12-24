import type { OssTool, StoredDetectorResult } from "@codescan/core";
import type {
  HistoryStore,
  ScanRecord,
  ScanRequestSnapshot,
  ScanRunRecord,
} from "@codescan/history";
import { type Mock, vi } from "vitest";

import type { RequestFingerprint } from "../../../fingerprint/request-fingerprint.js";
import { TEST_PI_PROVIDER } from "../../../pi/provider.fixture.js";
import type { Io } from "../../../process/io.js";
import type { ResolvedInput } from "../../../scan-command/scan-input.js";

const GITLEAKS_STREAM = "oss:gitleaks";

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

export const streamRun = (overrides: Partial<ScanRunRecord> = {}): ScanRunRecord => ({
  id: 4,
  scanId: "scan-1",
  kind: "stream",
  streamKey: GITLEAKS_STREAM,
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

export const ioOf = (): Io => ({
  out: () => undefined,
  err: () => undefined,
  env: { TEST_PI_API_KEY: "sentinel-key", PATH: "/bin", HOME: "/home/x" },
  isTty: false,
});

export const piSnapshotRequest: ScanRequestSnapshot = {
  ...request,
  piMode: "full",
  piTriageThreshold: 0.3,
};

export const changedThresholdFingerprint = (piRequest: ScanRequestSnapshot): RequestFingerprint =>
  fingerprint({
    configHash: "new-threshold",
    request: { ...piRequest, piTriageThreshold: 0.5 },
  });

export interface PiBatchDriftCase {
  readonly oldRequest: ScanRequestSnapshot;
  readonly old: ScanRecord;
  readonly batched: RequestFingerprint;
  readonly read: Mock<() => Map<string, StoredDetectorResult>>;
}

export const piBatchDriftCase = (): PiBatchDriftCase => {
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
  const read = vi.fn((): Map<string, StoredDetectorResult> => new Map());
  return { oldRequest, old, batched, read };
};

export interface CoverageCase {
  readonly baseline: readonly string[];
  readonly completed: readonly string[];
  readonly requested: string;
  readonly covered: boolean;
}

export const coverageCases: readonly CoverageCase[] = [
  { baseline: ["oss"], completed: [], requested: "oss:fio", covered: true },
  { baseline: ["oss:fio"], completed: [], requested: "oss", covered: false },
  {
    baseline: [],
    completed: ["oss:fio"],
    requested: GITLEAKS_STREAM,
    covered: false,
  },
  {
    baseline: [],
    completed: ["oss:fio", GITLEAKS_STREAM],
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

export const subsetToolsOf = (requested: string): readonly OssTool[] | undefined => {
  if (requested === "oss:fio") return ["fio"];
  if (requested === GITLEAKS_STREAM) return ["gitleaks"];
  return undefined;
};
