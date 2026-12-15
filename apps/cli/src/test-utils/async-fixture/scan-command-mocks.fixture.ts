import type {
  HistoryStore,
  ScanFinishStatus,
  ScanManifestHash,
  ScanManifestPath,
} from "@codescan/history";

import { createMutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { setField } from "./mutable-fixture.js";
export const historyPath = { value: "" };

export const preflightGate = {
  wait: undefined as (() => Promise<void>) | undefined,
  bypass: false,
};

export const historyControls = {
  failAt: undefined as string | undefined,
  events: createMutableArray<string>(),
  closedScopes: createMutableArray<string>(),
  writesAfterClose: createMutableArray<string>(),
  failCloseScope: undefined as string | undefined,
};

export const detectorControls = {
  calls: createMutableArray<string>(),
  stopAtPath: undefined as string | undefined,
  /** Path whose scan fails with oss-fio-timeout, before any stop signal. */
  errorAtPath: undefined as string | undefined,
  /** Signals the detector delivers, in order, when it reaches stopAtPath. */
  signals: ["SIGINT"] as ("SIGINT" | "SIGTERM" | "SIGHUP")[],
  emergencyCleanups: createMutableArray<string>(),
};

export const reportPathRace = {
  ancestor: undefined as string | undefined,
  target: undefined as string | undefined,
};

const beforeWriteOf =
  (scope: "central" | "report") =>
  (method: string): void => {
    splitStep0001(scope, method);
  };

const storeWriteHooks = (
  store: HistoryStore,
  beforeWrite: (method: string) => void,
): Record<string, unknown> => ({
  updateProgress: (...args: Parameters<HistoryStore["updateProgress"]>) =>
    splitStep0005(beforeWrite, store, args),
  recordGroup: (...args: Parameters<HistoryStore["recordGroup"]>) => {
    splitStep0007(beforeWrite, store, args);
  },
  recordManifest: (...args: Parameters<HistoryStore["recordManifest"]>) => {
    splitStep0008(beforeWrite, store, args);
  },
  recordManifestHashes: (...args: Parameters<HistoryStore["recordManifestHashes"]>) => {
    splitStep0009(beforeWrite, store, args);
  },
  recordReadVerdicts: (...args: Parameters<HistoryStore["recordReadVerdicts"]>) => {
    splitStep0010(beforeWrite, store, args);
  },
  finishScan: (...args: Parameters<HistoryStore["finishScan"]>) =>
    splitStep0011(beforeWrite, store, args),
});

export const historyMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof import("@codescan/history")>();
  return {
    ...actual,
    defaultHistoryPath: () => historyPath.value,
    openHistory: (path: string) => {
      const store = actual.openHistory(path);
      const scope: "central" | "report" = path === historyPath.value ? "central" : "report";
      return {
        ...store,
        ...storeWriteHooks(store, beforeWriteOf(scope)),
        close: () => {
          splitStep0003(scope, store);
        },
      };
    },
  };
};

const mockDetectors = (): Record<string, unknown> => ({
  removeLiveTempDirsSync: () => {
    detectorControls.emergencyCleanups.push("cleanup");
  },
  probeEndpointPin: () =>
    Promise.resolve({
      ok: true as const,
      modelRevision: "fixture-revision",
      routeFingerprint: "fixture-route",
    }),
  createOssDetector: () => ({
    id: "oss",
    version: "oss@fixture",
    close: () => Promise.resolve(),
    scan: ({ item }: { readonly item: { readonly path: string } }) => splitStep0004(item),
  }),
  // Full-mode Pi without a child process: every eligible file checks
  // clean, so the report bridge sees real per-path Pi states.
  createPiDetector: () => ({
    id: "pi",
    version: "pi@fixture",
    scan: ({ item }: { readonly item: { readonly path: string } }) => splitStep0006(item),
  }),
});

export const detectorsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof import("@codescan/detectors")>();
  return { ...actual, ...mockDetectors() };
};
export const preflightMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof import("../../preflight/preflight.js")>();
  return {
    ...actual,
    runPreflight: async (...args: Parameters<typeof actual.runPreflight>) => {
      await preflightGate.wait?.();
      if (preflightGate.bypass) {
        return { issues: [], notes: [], hints: [] };
      }
      return actual.runPreflight(...args);
    },
  };
};

export const reportPathsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof import("../../preflight/report-paths.js")>();
  const { symlink: createSymlink } = await import("node:fs/promises");
  return {
    ...actual,
    canonicalizeReportPath: async (path: string) => {
      const canonicalPath = await actual.canonicalizeReportPath(path);
      if (reportPathRace.ancestor !== undefined && reportPathRace.target !== undefined) {
        await createSymlink(reportPathRace.target, reportPathRace.ancestor, "dir");
        setField(reportPathRace, "ancestor", undefined);
        setField(reportPathRace, "target", undefined);
      }
      return canonicalPath;
    },
  };
};

export const viewerTemplateMock = (): Record<string, unknown> => ({
  loadHtmlTemplate: () => Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
});

function splitStep0001(scope: "central" | "report", method: string): void {
  const event = `${scope}.${method}`;
  historyControls.events.push(event);
  if (historyControls.closedScopes.includes(scope)) {
    historyControls.writesAfterClose.push(event);
  }
  if (historyControls.failAt === event) {
    throw new Error(`injected ${event}`);
  }
}

function splitStep0002(item: { readonly path: string }):
  | Promise<{ status: "error"; code: string }>
  | Promise<{
      status: "ok";
      findings: {
        kind: "person-name";
        excerpt: string;
        span: { startLine: number; endLine: number };
        confidence: "high";
        detectorVersion: string;
      }[];
    }> {
  return Promise.resolve({
    status: "ok" as const,
    findings:
      item.path === "src/a.ts"
        ? [
            {
              kind: "person-name" as const,
              excerpt: "{{PERSON:1}}",
              span: { startLine: 1, endLine: 1 },
              confidence: "high" as const,
              detectorVersion: "oss@fixture",
            },
          ]
        : [],
  });
}

function splitStep0003(scope: "central" | "report", store: HistoryStore): void {
  historyControls.events.push(`${scope}.close`);
  historyControls.closedScopes.push(scope);
  store.close();
  if (historyControls.failCloseScope === scope) {
    throw new Error(`injected ${scope}.close`);
  }
}

function splitStep0004(item: { readonly path: string }):
  | Promise<{ status: "error"; code: string }>
  | Promise<{
      status: "ok";
      findings: {
        kind: "person-name";
        excerpt: string;
        span: { startLine: number; endLine: number };
        confidence: "high";
        detectorVersion: string;
      }[];
    }> {
  detectorControls.calls.push(item.path);
  if (detectorControls.stopAtPath === item.path) {
    detectorControls.signals.forEach((signal) => {
      process.emit(signal);
    });
  }
  if (detectorControls.errorAtPath === item.path) {
    return Promise.resolve({
      status: "error" as const,
      code: "oss-fio-timeout",
    });
  }
  return splitStep0002(item);
}

function splitStep0005(
  beforeWrite: (method: string) => void,
  store: HistoryStore,
  args: [scanId: string, done: number, total: number, owner?: string, progressJson?: string | null],
): boolean {
  beforeWrite("updateProgress");
  return store.updateProgress(...args);
}

function splitStep0006(item: {
  readonly path: string;
}): Promise<{ status: "ok"; findings: never[] }> {
  detectorControls.calls.push(item.path);
  if (detectorControls.stopAtPath === item.path) {
    detectorControls.signals.forEach((signal) => {
      process.emit(signal);
    });
  }
  return Promise.resolve({ status: "ok" as const, findings: [] });
}

function splitStep0007(
  beforeWrite: (method: string) => void,
  store: HistoryStore,
  args: [
    scanId: string,
    group: import("@codescan/core").GroupCompleted,
    o?: { readonly owner?: string; readonly runId?: number } | undefined,
  ],
): void {
  beforeWrite("recordGroup");
  store.recordGroup(...args);
}

function splitStep0008(
  beforeWrite: (method: string) => void,
  store: HistoryStore,
  args: [scanId: string, entries: readonly ScanManifestPath[], owner?: string | undefined],
): void {
  beforeWrite("recordManifest");
  store.recordManifest(...args);
}

function splitStep0009(
  beforeWrite: (method: string) => void,
  store: HistoryStore,
  args: [scanId: string, hashes: readonly ScanManifestHash[], owner?: string | undefined],
): void {
  beforeWrite("recordManifestHashes");
  store.recordManifestHashes(...args);
}

function splitStep0010(
  beforeWrite: (method: string) => void,
  store: HistoryStore,
  args: [
    scanId: string,
    files: readonly import("@codescan/core").FileVerdict[],
    o?: { readonly owner?: string } | undefined,
  ],
): void {
  beforeWrite("recordReadVerdicts");
  store.recordReadVerdicts(...args);
}

function splitStep0011(
  beforeWrite: (method: string) => void,
  store: HistoryStore,
  args: [
    scanId: string,
    status: ScanFinishStatus,
    summary: unknown,
    finishedAt: number,
    o?: import("../../../../../packages/history/src/history-types/history-types.js").FinishScanOpts,
  ],
): boolean {
  beforeWrite("finishScan");
  return store.finishScan(...args);
}
