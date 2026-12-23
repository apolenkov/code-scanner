import type { Finding } from "@codescan/core";
import type { HistoryStore, OpenScanInput, ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";

import {
  CLOCK,
  LEASE_MS,
  SHA256_LENGTH,
  STREAM_FINISH_DELAY_MS,
  STREAM_START_DELAY_MS,
} from "../../../test-utils/async-fixture/test-values.fixture.js";
import { completedGroup, scanInput } from "../../../test-utils/ui-api/ui-fixtures.js";
import { serve, stores, storeWith } from "../../../test-utils/ui-api/ui-server.fixture.js";
import type { DriftInfo } from "../../cache-warning/dto.js";
import { uiReadStoreFrom } from "../../read/read.js";

const CONTRACT_SCAN_ID = "contract-scan";
const SCAN_ID = "scan-1";
const TOTAL_FILES = 3;

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "0123456789abcdef",
  paths: ["src/hr/payroll.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 12, endLine: 12 },
  excerpt: "Ив**ов",
  confidence: "high",
  detectorVersion: "agw@1.0.0",
  ...over,
});

export const seedScanHistory = (store: HistoryStore): void => {
  store.openScan(scanInput({ id: SCAN_ID, headSha: "a91c3f" }));
  store.openScan(
    scanInput({
      id: "scan-2",
      targetDir: "/repos/billing",
      startedAt: 2000,
    }),
  );
  store.recordGroup(SCAN_ID, completedGroup({ findings: [finding()] }));
  store.recordGroup(
    SCAN_ID,
    completedGroup({ paths: ["src/clean.ts"], sha256: "b".repeat(SHA256_LENGTH) }),
  );
  store.updateProgress(SCAN_ID, 1, TOTAL_FILES);
};

export interface ContractScanTimes {
  readonly startedAt: number;
  readonly finishedAt: number;
}

type DeadLeaseScan = Pick<NonNullable<Partial<OpenScanInput> | undefined>, "id" | "request">;

const deadLeaseScan = (): DeadLeaseScan => ({
  id: "scan-dead",
  request: {
    v: 1,
    streams: ["agw"],
    judge: "off",
    maxFileBytes: 1024,
    inputHashes: {
      internalDomains: "domains",
      roster: "roster",
      customSpecs: "specs",
    },
    detectors: ["agw@1.0.0"],
  },
});

const contractRequestSnapshot = (): ScanRequestSnapshot => ({
  v: 1,
  streams: ["agw", "oss"],
  ossTools: ["gitleaks", "fio"],
  judge: "off",
  deadlineAt: "2026-09-23T08:00:00.000Z",
  maxFileBytes: 4096,
  inputHashes: {
    internalDomains: "SENSITIVE_DOMAIN_HASH",
    roster: "SENSITIVE_ROSTER_HASH",
    customSpecs: "SENSITIVE_SPEC_HASH",
  },
  detectors: ["agw@1.0.0", "oss@0.1.0+gl:0123456789abcdef"],
});

export const sampleDrift = (): DriftInfo => ({
  headThen: "a91c3f",
  headNow: "b22d4e",
  filesAdded: 1,
  filesRemoved: 0,
  filesModified: 2,
});

const recordContractGroups = (history: HistoryStore): void => {
  history.recordGroup(
    CONTRACT_SCAN_ID,
    completedGroup({
      paths: ["src/flagged.ts"],
      sha256: "c".repeat(SHA256_LENGTH),
      findings: [finding({ paths: ["src/flagged.ts"] })],
      perStream: [
        ["agw", "checked"],
        ["oss", "skipped"],
      ],
    }),
  );
  history.recordGroup(
    CONTRACT_SCAN_ID,
    completedGroup({
      paths: ["src/clean.ts"],
      sha256: "b".repeat(SHA256_LENGTH),
      perStream: [
        ["agw", "checked"],
        ["oss", "checked"],
      ],
    }),
  );
};

const recordContractVerdicts = (history: HistoryStore): void => {
  history.recordReadVerdicts(CONTRACT_SCAN_ID, [
    {
      path: "src/skipped.ts",
      verdict: "skipped",
      reason: "symlink",
      findingIds: [],
    },
    {
      path: "src/error.ts",
      verdict: "error",
      code: "file-read-failed",
      findingIds: [],
    },
  ]);
};

const finishContractScan = (history: HistoryStore, finishedAt: number): void => {
  history.finishScan(
    CONTRACT_SCAN_ID,
    "stopped-deadline",
    {
      usage: { piTokens: { input: 3, output: 4 }, piCalls: 2 },
      diagnostics: [{ path: "/SENSITIVE/path", message: "SENSITIVE_SUMMARY" }],
      privateSummaryField: "SENSITIVE_EXTRA",
    },
    finishedAt,
  );
};

const finishContractStreamRun = (history: HistoryStore, finishedAt: number): number => {
  const streamRunId = history.openStreamRun(
    CONTRACT_SCAN_ID,
    "oss:fio",
    "SENSITIVE_DETECTOR_FP",
    "SENSITIVE_INPUT_FP",
    { startedAt: finishedAt + STREAM_START_DELAY_MS, detail: { secret: "SENSITIVE_RUN" } },
  );
  history.finishScanRun(streamRunId, {
    status: "completed",
    finishedAt: finishedAt + STREAM_FINISH_DELAY_MS,
    markStream: "oss",
    detail: { secret: "SENSITIVE_RUN" },
  });
  return streamRunId;
};

const seedContractScan = (
  history: HistoryStore,
  times: ContractScanTimes,
  requestSnapshot: ScanRequestSnapshot,
): readonly number[] => {
  const scanRunId = history.openScan(
    scanInput({
      id: CONTRACT_SCAN_ID,
      targetDir: "/repos/contract-repo",
      streams: ["agw", "oss"],
      request: requestSnapshot,
      startedAt: times.startedAt,
      total: 4,
    }),
  );
  recordContractGroups(history);
  recordContractVerdicts(history);
  finishContractScan(history, times.finishedAt);
  const streamRunId = finishContractStreamRun(history, times.finishedAt);
  return [scanRunId, streamRunId];
};

export interface ContractHistoryFixture {
  readonly port: number;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly runIds: readonly number[];
}

export const serveContractHistory = async (): Promise<ContractHistoryFixture> => {
  const startedAt = Date.parse("2026-09-23T07:00:00.000Z");
  const finishedAt = Date.parse("2026-09-23T08:15:00.000Z");
  const history = storeWith();
  const runIds = seedContractScan(history, { startedAt, finishedAt }, contractRequestSnapshot());
  const { port } = await serve({ store: uiReadStoreFrom(history) });
  return { port, startedAt, finishedAt, runIds };
};

export const seedDeadLeaseHistory = (dbPath: string): void => {
  const dead = openHistory(dbPath, { now: () => CLOCK.started });
  stores.push(dead);
  dead.openScan(scanInput({ id: "scan-done", startedAt: 2000 }));
  dead.finishScan("scan-done", "completed", null, CLOCK.afterFinish);
  const deadToken = dead.acquireRun("scan-dead", "dead-owner", LEASE_MS);
  if (deadToken === undefined) throw new Error("expected the run lease");
  dead.openScan(scanInput({ ...deadLeaseScan() }), deadToken);
};
