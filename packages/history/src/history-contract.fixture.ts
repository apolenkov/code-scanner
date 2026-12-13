import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { DetectorId, Finding, GroupCompleted } from "@codescan/core";
import { afterEach } from "vitest";

import type { HistoryStore, ScanRequestSnapshot } from "./index.js";
import { openHistory } from "./index.js";

const SRC_DIR = fileURLToPath(new URL(".", import.meta.url));
export const REPO_ROOT = join(SRC_DIR, "..", "..", "..");

const dirs: string[] = [];
export const stores: HistoryStore[] = [];

export const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "code-scanner-history-v3-"));
  dirs.push(dir);
  return dir;
};

export const dbPathIn = (dir: string): string => join(dir, "history.db");

export const openStore = (dbPath: string, now?: () => number): HistoryStore => {
  const store =
    now === undefined ? openHistory(dbPath) : openHistory(dbPath, { now });
  stores.push(store);
  return store;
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
  readonly perStream?: readonly (readonly [
    DetectorId,
    "checked" | "skipped" | "error",
  ])[];
  readonly errorCode?: string;
  readonly resumeKeys?: readonly string[];
}

export const completedGroup = (spec: GroupSpec = {}): GroupCompleted => {
  const paths = spec.paths ?? ["src/a.ts"];
  const sha256 = spec.sha256 ?? "a".repeat(64);
  const canonicalPath = paths[0] ?? "src/a.ts";
  return {
    sha256,
    paths,
    scan: {
      group: {
        canonical: {
          path: canonicalPath,
          absPath: `/repo/${canonicalPath}`,
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        },
        members: paths.map((path) => ({
          path,
          absPath: `/repo/${path}`,
          mode: 0o10_0644,
          sha256,
          sizeBytes: 10,
        })),
        paths,
        ...(spec.skippedReason === undefined
          ? {}
          : { skippedReason: spec.skippedReason }),
      },
      findings: spec.findings ?? [],
      errorCode: spec.errorCode,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      perStream: new Map(spec.perStream ?? [["oss", "checked"]]),
    },
    resumeKeys: spec.resumeKeys ?? [`${sha256}|oss`],
  };
};

export const request = (
  over: Partial<ScanRequestSnapshot> = {},
): ScanRequestSnapshot => ({
  v: 1,
  streams: ["oss", "pi"],
  judge: "off",
  maxFileBytes: 1_048_576,
  inputHashes: {
    internalDomains: "h-dom",
    roster: "h-roster",
    customSpecs: "h-spec",
  },
  detectors: [`oss@0.1.0+gl:${"a".repeat(64)}`, "pi@0.1.0"],
  ...over,
});

export const scanInput = (
  over: Partial<Parameters<HistoryStore["openScan"]>[0]> = {},
) => ({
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
export const registerCleanup = (): void => {
  afterEach(() => {
    for (const store of stores.splice(0)) {
      store.close();
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
};
