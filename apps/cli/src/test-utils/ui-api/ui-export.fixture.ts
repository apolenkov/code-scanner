import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { DetectorId, FileRef, Finding, GroupCompleted, PiFindingReview } from "@codescan/core";
import type { ScanRequestSnapshot } from "@codescan/history";
import { defaultHistoryPath, openHistory } from "@codescan/history";
import { vi } from "vitest";

import { historicJevFingerprint } from "../../exit-code/judge-overlay.js";
import { createMutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { setField } from "../async-fixture/mutable-fixture.js";
import { SHA256_LENGTH } from "../async-fixture/test-values.fixture.js";
import { reportControl } from "./ui-export-mocks.fixture.js";

const SCAN_FINISHED_AT = 1030;

const roots = createMutableArray<string>();

export const stores = createMutableArray<ReturnType<typeof openHistory>>();

export const cleanupFixtures = (): void => {
  setField(reportControl, "failAfterWrite", false);
  vi.unstubAllEnvs();
  stores.splice(0).forEach((store) => {
    store.close();
  });
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true, force: true });
  });
};

export const makeHome = async (): Promise<{ root: string; dbPath: string }> => {
  const root = mkdtempSync(join(tmpdir(), "code-scanner-export-test-"));
  roots.push(root);
  const home = join(root, "home");
  await mkdir(home, { recursive: true, mode: 0o700 });
  vi.stubEnv("HOME", home);
  return { root, dbPath: defaultHistoryPath() };
};

export const historyAt = (dbPath: string): ReturnType<typeof openHistory> => {
  const store = openHistory(dbPath);
  stores.push(store);
  return store;
};

export const storedRequestJson = (dbPath: string, scanId: string): string => {
  const db = new DatabaseSync(dbPath);
  try {
    return String(
      db.prepare("SELECT request_json FROM scans WHERE id = ?").get(scanId)?.request_json,
    );
  } finally {
    db.close();
  }
};

export const setStoredRequestJson = (
  dbPath: string,
  scanId: string,
  json: string | Uint8Array,
): void => {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare("UPDATE scans SET request_json = ? WHERE id = ?").run(json, scanId);
  } finally {
    db.close();
  }
};

const testFinding = (id: string, path: string, excerpt: string): Finding => ({
  id,
  paths: [path],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 2, endLine: 2 },
  excerpt,
  confidence: "high",
  detectorVersion: "agw@1.0.0",
});

export const testSha = (value: string): string =>
  Buffer.from(value).toString("hex").padEnd(SHA256_LENGTH, "0").slice(0, SHA256_LENGTH);

interface RecordGroupEvidence {
  readonly piStatus?: GroupCompleted["scan"]["piStatus"];
  readonly piReason?: GroupCompleted["scan"]["piReason"];
  readonly piSelectionReason?: GroupCompleted["scan"]["piSelectionReason"];
  readonly piReviews?: readonly PiFindingReview[];
}

interface RecordScanInput {
  readonly id: string;
  readonly excerpt: string;
  readonly reveal?: boolean;
  readonly judge?: "jev" | "off";
  readonly summary?: unknown;
  readonly detail?: unknown;
  readonly streams?: readonly DetectorId[];
  readonly piMode?: "full" | "triage";
}

interface GroupFindingInput {
  readonly id: string;
  readonly path: string;
  readonly excerpt: string;
  readonly detector: DetectorId;
  readonly evidence: RecordGroupEvidence;
}

interface GroupScanInput extends GroupFindingInput {
  readonly contentHash: string;
}

type RecordGroupArgs = [
  store: ReturnType<typeof openHistory>,
  scanId: string,
  id: string,
  path: string,
  excerpt: string,
  detector?: DetectorId,
  contentSha?: string,
  evidence?: RecordGroupEvidence,
];

const evidenceFields = (evidence: RecordGroupEvidence): Partial<GroupCompleted["scan"]> => ({
  ...(evidence.piStatus === undefined ? {} : { piStatus: evidence.piStatus }),
  ...(evidence.piReason === undefined ? {} : { piReason: evidence.piReason }),
  ...(evidence.piSelectionReason === undefined
    ? {}
    : { piSelectionReason: evidence.piSelectionReason }),
});

const fileRefFor = (
  path: string,
  contentHash: string,
): Pick<FileRef, "path" | "absPath" | "mode" | "sha256" | "sizeBytes"> => ({
  path,
  absPath: `/repo/${path}`,
  mode: 0o10_0644,
  sha256: contentHash,
  sizeBytes: 10,
});

const findingsForRecordGroup = (input: GroupFindingInput): GroupCompleted["scan"]["findings"] => [
  {
    ...testFinding(input.id, input.path, input.excerpt),
    detectors: [input.detector],
    detectorVersion: `${input.detector}@1.0.0`,
    ...(input.evidence.piReviews === undefined ? {} : { piReviews: input.evidence.piReviews }),
  },
];

const scanForRecordGroup = (input: GroupScanInput): GroupCompleted["scan"] => ({
  group: {
    canonical: fileRefFor(input.path, input.contentHash),
    members: [fileRefFor(input.path, input.contentHash)],
    paths: [input.path],
  },
  findings: findingsForRecordGroup(input),
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: input.evidence.piStatus === "checked",
  ...evidenceFields(input.evidence),
  perStream: new Map<DetectorId, "checked">([
    [input.detector, "checked"],
    ...(input.evidence.piStatus === "checked" ? ([["pi", "checked"]] as const) : []),
  ]),
});

export const recordGroup = (
  ...[
    store,
    scanId,
    id,
    path,
    excerpt,
    detector = "agw",
    contentSha,
    evidence = {},
  ]: RecordGroupArgs
): void => {
  const contentHash = contentSha ?? testSha(id);
  const group: GroupCompleted = {
    sha256: contentHash,
    paths: [path],
    scan: scanForRecordGroup({ id, path, excerpt, detector, evidence, contentHash }),
    resumeKeys: [`${contentHash}|${detector}`],
  };
  store.recordGroup(scanId, group);
};

const requestFor = (
  streams: readonly DetectorId[],
  input: RecordScanInput,
): ScanRequestSnapshot => ({
  v: 1,
  streams,
  ...(input.piMode === undefined ? {} : { piMode: input.piMode }),
  judge: input.judge ?? "off",
  maxFileBytes: 1_048_576,
  inputHashes: {
    internalDomains: "domain-hash",
    roster: "roster-hash",
    customSpecs: "custom-hash",
  },
  detectors: [
    ...streams.map((stream) => `${stream}@1.0.0`),
    ...(input.judge === "jev" ? [historicJevFingerprint()] : []),
  ],
});

export const recordScan = (store: ReturnType<typeof openHistory>, input: RecordScanInput): void => {
  const streams = input.streams ?? ["agw"];
  store.openScan({
    id: input.id,
    targetDir: "/repo",
    headSha: "head-1",
    streams,
    configHash: "config-hash",
    reveal: input.reveal ?? false,
    total: 1,
    startedAt: 1000,
    request: requestFor(streams, input),
  });
  recordGroup(store, input.id, `finding-${input.id}`, `${input.id}.ts`, input.excerpt);
  store.finishScan(
    input.id,
    "completed",
    input.summary ?? {
      durationMs: 30,
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 0 },
    },
    SCAN_FINISHED_AT,
    { runDetail: input.detail },
  );
};

export const openOutputDb = (outDir: string): DatabaseSync =>
  new DatabaseSync(join(outDir, "findings.db"), { readOnly: true });
