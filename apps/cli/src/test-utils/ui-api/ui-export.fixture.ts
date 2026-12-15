import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { DetectorId, Finding, GroupCompleted, PiFindingReview } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { defaultHistoryPath, openHistory } from "@codescan/history";
import { vi } from "vitest";

import { historicJevFingerprint } from "../../exit-code/judge-overlay.js";
import { createMutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { setField } from "../async-fixture/mutable-fixture.js";
import { reportControl } from "./ui-export-mocks.fixture.js";

const roots = createMutableArray<string>();

export const stores = createMutableArray<ReturnType<typeof openHistory>>();

export const cleanupFixtures = (): void => {
  setField(reportControl, "failAfterWrite", false);
  vi.unstubAllEnvs();
  stores.splice(0).forEach((store) => {
    {
      store.close();
    }
  });
  roots.splice(0).forEach((root) => {
    {
      rmSync(root, { recursive: true, force: true });
    }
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
  Buffer.from(value).toString("hex").padEnd(64, "0").slice(0, 64);

interface RecordGroupEvidence {
  readonly piStatus?: GroupCompleted["scan"]["piStatus"];
  readonly piReason?: GroupCompleted["scan"]["piReason"];
  readonly piSelectionReason?: GroupCompleted["scan"]["piSelectionReason"];
  readonly piReviews?: readonly PiFindingReview[];
}

const evidenceFields = (evidence: RecordGroupEvidence): Partial<GroupCompleted["scan"]> => ({
  ...(evidence.piStatus === undefined ? {} : { piStatus: evidence.piStatus }),
  ...(evidence.piReason === undefined ? {} : { piReason: evidence.piReason }),
  ...(evidence.piSelectionReason === undefined
    ? {}
    : { piSelectionReason: evidence.piSelectionReason }),
});

const findingsForRecordGroup = (
  ...[id, path, excerpt, detector, evidence]: [
    id: string,
    path: string,
    excerpt: string,
    detector: DetectorId,
    evidence: RecordGroupEvidence,
  ]
): GroupCompleted["scan"]["findings"] => [
  {
    ...testFinding(id, path, excerpt),
    detectors: [detector],
    detectorVersion: `${detector}@1.0.0`,
    ...(evidence.piReviews === undefined ? {} : { piReviews: evidence.piReviews }),
  },
];

const scanForRecordGroup = (
  ...[id, path, excerpt, detector, evidence, sha256]: [
    id: string,
    path: string,
    excerpt: string,
    detector: DetectorId,
    evidence: RecordGroupEvidence,
    sha256: string,
  ]
): GroupCompleted["scan"] => ({
  group: {
    canonical: { ...splitObject0003(path, sha256) },
    ...splitObject0001(path, sha256),
  },
  findings: findingsForRecordGroup(id, path, excerpt, detector, evidence),
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: evidence.piStatus === "checked",
  ...evidenceFields(evidence),
  ...splitObject0004(detector, evidence),
});

export const recordGroup = (
  ...[store, scanId, id, path, excerpt, detector = "agw", contentSha, evidence = {}]: SplitType0001
): void => {
  const sha256 = contentSha ?? testSha(id);
  const group: GroupCompleted = {
    sha256,
    paths: [path],
    scan: scanForRecordGroup(id, path, excerpt, detector, evidence, sha256),
    resumeKeys: [`${sha256}|${detector}`],
  };
  splitStep0035(store, scanId, group);
};
export const recordScan = (store: ReturnType<typeof openHistory>, input: SplitType0002): void => {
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
    ...splitObject0002(streams, input),
  });
  splitStep0036(store, input);
};

export const openOutputDb = (outDir: string): DatabaseSync =>
  new DatabaseSync(join(outDir, "findings.db"), { readOnly: true });

function splitStep0001(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  store.recordGroup(scanId, group);
}

function splitStep0002(
  store: HistoryStore,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void {
  recordGroup(store, input.id, `finding-${input.id}`, `${input.id}.ts`, input.excerpt);
  store.finishScan(
    input.id,
    "completed",
    input.summary ?? {
      durationMs: 30,
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 30, layaCallMs: 0, piCallMs: 0 },
    },
    1030,
    { runDetail: input.detail },
  );
}

function splitStep0003(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0001(store, scanId, group);
}

function splitStep0004(
  store: HistoryStore,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void {
  splitStep0002(store, input);
}

function splitStep0005(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0003(store, scanId, group);
}

function splitStep0006(
  store: HistoryStore,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void {
  splitStep0004(store, input);
}

function splitStep0007(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0005(store, scanId, group);
}

function splitStep0008(
  store: HistoryStore,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void {
  splitStep0006(store, input);
}

function splitStep0009(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0007(store, scanId, group);
}

function splitStep0010(
  store: HistoryStore,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void {
  splitStep0008(store, input);
}

function splitStep0011(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0009(store, scanId, group);
}

function splitStep0012(
  store: HistoryStore,
  input: {
    readonly id: string;
    readonly excerpt: string;
    readonly reveal?: boolean;
    readonly judge?: "jev" | "off";
    readonly summary?: unknown;
    readonly detail?: unknown;
    readonly streams?: readonly DetectorId[];
    readonly piMode?: "full" | "triage";
  },
): void {
  splitStep0010(store, input);
}

type SplitType0001 = [
  store: ReturnType<typeof openHistory>,
  scanId: string,
  id: string,
  path: string,
  excerpt: string,
  detector?: DetectorId,
  contentSha?: string,
  evidence?: RecordGroupEvidence,
];
interface SplitType0002 {
  readonly id: string;
  readonly excerpt: string;
  readonly reveal?: boolean;
  readonly judge?: "jev" | "off";
  readonly summary?: unknown;
  readonly detail?: unknown;
  readonly streams?: readonly DetectorId[];
  readonly piMode?: "full" | "triage";
}

function splitStep0013(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0011(store, scanId, group);
}

function splitStep0014(store: HistoryStore, input: SplitType0002): void {
  splitStep0012(store, input);
}

function splitStep0015(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0013(store, scanId, group);
}

function splitStep0016(store: HistoryStore, input: SplitType0002): void {
  splitStep0014(store, input);
}

function splitStep0017(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0015(store, scanId, group);
}

function splitStep0018(store: HistoryStore, input: SplitType0002): void {
  splitStep0016(store, input);
}

function splitStep0019(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0017(store, scanId, group);
}

function splitStep0020(store: HistoryStore, input: SplitType0002): void {
  splitStep0018(store, input);
}

function splitStep0021(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0019(store, scanId, group);
}

function splitStep0022(store: HistoryStore, input: SplitType0002): void {
  splitStep0020(store, input);
}

function splitStep0023(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0021(store, scanId, group);
}

function splitStep0024(store: HistoryStore, input: SplitType0002): void {
  splitStep0022(store, input);
}

function splitStep0025(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0023(store, scanId, group);
}

function splitStep0026(store: HistoryStore, input: SplitType0002): void {
  splitStep0024(store, input);
}

function splitStep0027(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0025(store, scanId, group);
}

function splitStep0028(store: HistoryStore, input: SplitType0002): void {
  splitStep0026(store, input);
}

function splitStep0029(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0027(store, scanId, group);
}

function splitStep0030(store: HistoryStore, input: SplitType0002): void {
  splitStep0028(store, input);
}

function splitStep0031(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0029(store, scanId, group);
}

function splitStep0032(store: HistoryStore, input: SplitType0002): void {
  splitStep0030(store, input);
}

function splitStep0033(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0031(store, scanId, group);
}

function splitStep0034(store: HistoryStore, input: SplitType0002): void {
  splitStep0032(store, input);
}

function splitStep0035(store: HistoryStore, scanId: string, group: GroupCompleted): void {
  splitStep0033(store, scanId, group);
}

function splitStep0036(store: HistoryStore, input: SplitType0002): void {
  splitStep0034(store, input);
}

type SplitObject0001Type = Pick<
  import("../../../../../packages/core/src/application/scan-stream-control/scan-types.js").DedupeGroup,
  "members" | "paths"
>;
function splitObject0001(path: string, sha256: string): SplitObject0001Type {
  return {
    members: [
      {
        path,
        absPath: `/repo/${path}`,
        mode: 0o10_0644,
        sha256,
        sizeBytes: 10,
      },
    ],
    paths: [path],
  };
}

type SplitObject0002Type = Pick<import("@codescan/history").OpenScanInput, "request">;
function splitObject0002(
  streams: readonly DetectorId[],
  input: SplitType0002,
): SplitObject0002Type {
  return {
    request: {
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
    },
  };
}

type SplitObject0003Type = Pick<
  import("@codescan/core").FileRef,
  "path" | "absPath" | "mode" | "sha256" | "sizeBytes"
>;
function splitObject0003(path: string, sha256: string): SplitObject0003Type {
  return { path, absPath: `/repo/${path}`, mode: 0o10_0644, sha256, sizeBytes: 10 };
}

type SplitObject0004Type = Pick<
  import("../../../../../packages/core/src/application/scan-stream-control/scan-types.js").GroupScan,
  "perStream"
>;
function splitObject0004(detector: DetectorId, evidence: RecordGroupEvidence): SplitObject0004Type {
  return {
    perStream: new Map<DetectorId, "checked">([
      [detector, "checked"],
      ...(evidence.piStatus === "checked" ? ([["pi", "checked"]] as const) : []),
    ]),
  };
}
