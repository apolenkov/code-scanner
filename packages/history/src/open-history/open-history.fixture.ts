import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

import type { DetectorId, Finding, GroupCompleted, PiFindingReview } from "@codescan/core";
import { afterEach, onTestFinished, vi } from "vitest";

import type {
  GroupStreamStatus,
  HistoryStore,
  OpenScanInput,
} from "../history-contract/history-store.js";
import { openHistory } from "../index.js";

export const tempDir = (prefix = "code-scanner-history-test-"): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

export const openStore = (dbPath: string): HistoryStore => {
  const store = openHistory(dbPath);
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
  const sha256 = spec.sha256 ?? "a".repeat(64);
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

export const scanInput = (over: Partial<OpenScanInput> = {}): OpenScanInput => ({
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
  const probeCall = vi.fn();
  const originalPrepare = Reflect.get(DatabaseSync.prototype, "prepare");
  const wrappedPrepare = new Proxy(originalPrepare, {
    apply: (target, thisArg, args: [sql: string]): StatementSync => {
      const statement = Reflect.apply(target, thisArg, args);
      if (!args[0].includes("SELECT EXISTS") || !args[0].includes("json_each")) {
        return statement;
      }
      return new Proxy(statement, {
        get: (statementTarget, prop) => {
          const value: unknown = Reflect.get(statementTarget, prop);
          if (prop !== "get" || typeof value !== "function") return value;
          return (...getArgs: readonly unknown[]): unknown => {
            probeCall();
            return Reflect.apply(value, statementTarget, getArgs);
          };
        },
      });
    },
  });
  vi.spyOn(DatabaseSync.prototype, "prepare").mockImplementation(wrappedPrepare);
  return () => probeCall.mock.calls.length;
};

export const registerCleanup = (): void => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
};
