import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";

import type { PiFindingReview } from "@codescan/core";
import { afterEach, onTestFinished, vi } from "vitest";

import type { OpenScanInput } from "../history-contract/history-store.js";

export { completedGroup, dbPathIn, finding, openStore } from "../history-contract.fixture.js";

export const tempDir = (prefix = "code-scanner-history-test-"): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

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
