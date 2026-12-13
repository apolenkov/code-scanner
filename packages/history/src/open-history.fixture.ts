import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type {
  DetectorId,
  Finding,
  GroupCompleted,
  PiFindingReview,
} from "@codescan/core";
import { afterEach, vi } from "vitest";

import type {
  GroupStreamStatus,
  HistoryStore,
  OpenScanInput,
} from "./history-store.js";
import { openHistory } from "./index.js";

const dirs: string[] = [];
export const stores: HistoryStore[] = [];

export const tempDir = (prefix = "code-scanner-history-test-"): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};

export const openStore = (dbPath: string): HistoryStore => {
  const store = openHistory(dbPath);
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

export const PI_REVIEW: PiFindingReview = {
  sourceId: "laya:src/a.ts:1:personal",
  findingId: "0123456789abcdef",
  sourceDetector: "laya",
  verdict: "dispute",
  reason: "wrong-kind",
  span: { startLine: 3, endLine: 5 },
  provenance: {
    providerId: "openai",
    modelId: "qwen3.8",
    modelRevision: "unknown",
    routeFingerprint: "route:prod-a",
    detectorVersion: "pi@1.0.0",
    contractVersion: "pi-review-v1",
  },
};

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

export const scanInput = (
  over: Partial<OpenScanInput> = {},
): OpenScanInput => ({
  id: "scan-1",
  targetDir: "/repo",
  streams: ["oss", "pi"],
  configHash: "cfg-1",
  reveal: false,
  total: 3,
  startedAt: 1000,
  ...over,
});

export const dbPathIn = (dir: string): string => join(dir, "history.db");

/** Wraps DatabaseSync.prepare so every .get() on the stored-findings
 * probe (the EXISTS/json_each statement) is counted — the expensive
 * scan must stay off the common verdict paths. Must run before
 * openStore: statements are prepared inside openHistory. */
export const countProbeRuns = (): (() => number) => {
  let runs = 0;
  const original = Reflect.get(DatabaseSync.prototype, "prepare");
  vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    const stmt = original.call(this, sql);
    if (!sql.includes("SELECT EXISTS") || !sql.includes("json_each")) {
      return stmt;
    }
    return new Proxy(stmt, {
      get: (target, prop) => {
        const value: unknown = Reflect.get(target, prop);
        return prop === "get" && typeof value === "function"
          ? (...args: readonly unknown[]) => {
              runs += 1;
              return Reflect.apply(value, target, args) as unknown;
            }
          : value;
      },
    });
  });
  return () => runs;
};
export const registerCleanup = (): void => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const store of stores.splice(0)) {
      store.close();
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });
};
