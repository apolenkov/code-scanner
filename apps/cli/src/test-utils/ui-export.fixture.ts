import { mkdtempSync, rmSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  DetectorId,
  Finding,
  GroupCompleted,
  PiFindingReview,
} from "@codescan/core";
import { defaultHistoryPath, openHistory } from "@codescan/history";
import { vi } from "vitest";

import { historicJevFingerprint } from "../judge-overlay.js";
import { reportControl } from "./ui-export-mocks.fixture.js";

const roots: string[] = [];

export const stores: ReturnType<typeof openHistory>[] = [];

export const cleanupFixtures = () => {
  reportControl.failAfterWrite = false;
  vi.unstubAllEnvs();
  for (const store of stores.splice(0)) {
    store.close();
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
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
      db.prepare("SELECT request_json FROM scans WHERE id = ?").get(scanId)
        ?.request_json,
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
    db.prepare("UPDATE scans SET request_json = ? WHERE id = ?").run(
      json,
      scanId,
    );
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

export const recordGroup = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
  id: string,
  path: string,
  excerpt: string,
  detector: DetectorId = "agw",
  contentSha?: string,
  evidence: {
    readonly piStatus?: GroupCompleted["scan"]["piStatus"];
    readonly piReason?: GroupCompleted["scan"]["piReason"];
    readonly piSelectionReason?: GroupCompleted["scan"]["piSelectionReason"];
    readonly piReviews?: readonly PiFindingReview[];
  } = {},
): void => {
  const sha256 = contentSha ?? testSha(id);
  const group: GroupCompleted = {
    sha256,
    paths: [path],
    scan: {
      group: {
        canonical: {
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        },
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
      },
      findings: [
        {
          ...testFinding(id, path, excerpt),
          detectors: [detector],
          detectorVersion: `${detector}@1.0.0`,
          ...(evidence.piReviews === undefined
            ? {}
            : { piReviews: evidence.piReviews }),
        },
      ],
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: evidence.piStatus === "checked",
      ...(evidence.piStatus === undefined
        ? {}
        : { piStatus: evidence.piStatus }),
      ...(evidence.piReason === undefined
        ? {}
        : { piReason: evidence.piReason }),
      ...(evidence.piSelectionReason === undefined
        ? {}
        : { piSelectionReason: evidence.piSelectionReason }),
      perStream: new Map<DetectorId, "checked">([
        [detector, "checked"],
        ...(evidence.piStatus === "checked"
          ? ([["pi", "checked"]] as const)
          : []),
      ]),
    },
    resumeKeys: [`${sha256}|${detector}`],
  };
  store.recordGroup(scanId, group);
};

export const recordScan = (
  store: ReturnType<typeof openHistory>,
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
): void => {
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
  });
  recordGroup(
    store,
    input.id,
    `finding-${input.id}`,
    `${input.id}.ts`,
    input.excerpt,
  );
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
};

export const openOutputDb = (outDir: string): DatabaseSync =>
  new DatabaseSync(join(outDir, "findings.db"), { readOnly: true });
