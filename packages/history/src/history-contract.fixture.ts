import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Interface } from "node:readline";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import type { DetectorId, Finding, GroupCompleted } from "@codescan/core";
import { onTestFinished } from "vitest";

import type {
  GroupStreamStatus,
  HistoryStore,
  OpenScanInput,
  ScanRequestSnapshot,
} from "./index.js";
import { openHistory } from "./index.js";

/** Hex digits of a SHA-256 digest. */
const SHA256_LENGTH = 64;

const SRC_DIR = fileURLToPath(new URL("./", import.meta.url));
const REPO_ROOT = join(SRC_DIR, "..", "..", "..");

export interface ChildHandle {
  readonly child: ChildProcessWithoutNullStreams;
  readonly lines: Interface;
}

export const spawnHistoryChild = (dbPath: string, source: string): ChildHandle => {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--conditions=source", "--input-type=module", "-e", source],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, CODESCAN_HISTORY_DB: dbPath },
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const lines = createInterface({ input: child.stdout });
  return { child, lines };
};

export const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-v3-"));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

export const dbPathIn = (dir: string): string => join(dir, "history.db");

export const openStore = (dbPath: string, now?: () => number): HistoryStore => {
  const store = now === undefined ? openHistory(dbPath) : openHistory(dbPath, { now });
  const state = { closed: false };
  const close = (): void => {
    if (state.closed) return;
    store.close();
    Reflect.set(state, "closed", true);
  };
  onTestFinished(close);
  return { ...store, close };
};

export const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "0123456789abcdef",
  paths: ["src/a.ts"],
  kind: "credential-secret",
  detectors: ["oss"],
  severity: "high",
  span: { startLine: 3, endLine: 5 },
  excerpt: "AK…LE [20]",
  confidence: "high",
  detectorVersion: "oss@1.0.0",
  ...over,
});

interface GroupSpec {
  readonly paths?: readonly string[];
  readonly sha256?: string;
  readonly skippedReason?: "size" | "binary";
  readonly findings?: readonly Finding[];
  readonly perStream?: readonly (readonly [DetectorId, GroupStreamStatus])[];
  readonly errorCode?: string;
  readonly resumeKeys?: readonly string[];
  readonly piStatus?: GroupCompleted["scan"]["piStatus"];
  readonly piReason?: GroupCompleted["scan"]["piReason"];
  readonly piSelectionReason?: GroupCompleted["scan"]["piSelectionReason"];
}

const groupMember = (
  path: string,
  sha256: string,
): GroupCompleted["scan"]["group"]["canonical"] => ({
  path,
  absPath: `/repo/${path}`,
  mode: 0o10_0644,
  sha256,
  sizeBytes: 10,
});

const groupOf = (
  paths: readonly string[],
  sha256: string,
  skippedReason: "size" | "binary" | undefined,
): GroupCompleted["scan"]["group"] => ({
  canonical: groupMember(paths[0] ?? "src/a.ts", sha256),
  members: paths.map((path) => groupMember(path, sha256)),
  paths,
  ...(skippedReason === undefined ? {} : { skippedReason }),
});

export const completedGroup = (spec: GroupSpec = {}): GroupCompleted => {
  const paths = spec.paths ?? ["src/a.ts"];
  const sha256 = spec.sha256 ?? "a".repeat(SHA256_LENGTH);
  return {
    sha256,
    paths,
    scan: {
      group: groupOf(paths, sha256, spec.skippedReason),
      findings: spec.findings ?? [],
      errorCode: spec.errorCode,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      ...(spec.piStatus === undefined ? {} : { piStatus: spec.piStatus }),
      ...(spec.piReason === undefined ? {} : { piReason: spec.piReason }),
      ...(spec.piSelectionReason === undefined
        ? {}
        : { piSelectionReason: spec.piSelectionReason }),
      perStream: new Map(spec.perStream ?? [["oss", "checked"]]),
    },
    resumeKeys: spec.resumeKeys ?? [`${sha256}|oss`],
  };
};

export const request = (over: Partial<ScanRequestSnapshot> = {}): ScanRequestSnapshot => ({
  v: 1,
  streams: ["oss", "pi"],
  judge: "off",
  maxFileBytes: 1_048_576,
  inputHashes: {
    internalDomains: "h-dom",
    roster: "h-roster",
    customSpecs: "h-spec",
  },
  detectors: [`oss@0.1.0+gl:${"a".repeat(SHA256_LENGTH)}`, "pi@0.1.0"],
  ...over,
});

export const scanInput = (
  over: Partial<Parameters<HistoryStore["openScan"]>[0]> = {},
): OpenScanInput => ({
  id: "scan-1",
  targetDir: "/repo",
  streams: ["oss", "pi"] as DetectorId[],
  configHash: "cfg-1",
  reveal: false,
  total: 3,
  startedAt: 1000,
  request: request(),
  ...over,
});
