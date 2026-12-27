import type { RawFindingInput } from "@codescan/core";
import type * as codescanDetectors from "@codescan/detectors";
import type * as codescanHistory from "@codescan/history";
import type { HistoryStore } from "@codescan/history";

import type * as preflightModule from "../../preflight/preflight.js";
import type * as reportPathsModule from "../../run-report/report-paths.js";
import { createMutableArray } from "../../state/mutable-collections.js";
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

export const detectorFindings: { value: readonly RawFindingInput[] | undefined } = {
  value: undefined,
};

export const reportPathRace = {
  ancestor: undefined as string | undefined,
  target: undefined as string | undefined,
};

type OssScanResult =
  | { status: "error"; code: string }
  | {
      status: "ok";
      findings: readonly RawFindingInput[];
    };

const storeWriteHooks = (
  store: HistoryStore,
  beforeWrite: (method: string) => void,
): Record<string, unknown> => ({
  updateProgress: (...args: Parameters<HistoryStore["updateProgress"]>) => {
    beforeWrite("updateProgress");
    return store.updateProgress(...args);
  },
  recordGroup: (...args: Parameters<HistoryStore["recordGroup"]>) => {
    beforeWrite("recordGroup");
    store.recordGroup(...args);
  },
  recordManifest: (...args: Parameters<HistoryStore["recordManifest"]>) => {
    beforeWrite("recordManifest");
    store.recordManifest(...args);
  },
  recordManifestHashes: (...args: Parameters<HistoryStore["recordManifestHashes"]>) => {
    beforeWrite("recordManifestHashes");
    store.recordManifestHashes(...args);
  },
  recordReadVerdicts: (...args: Parameters<HistoryStore["recordReadVerdicts"]>) => {
    beforeWrite("recordReadVerdicts");
    store.recordReadVerdicts(...args);
  },
  finishScan: (...args: Parameters<HistoryStore["finishScan"]>) => {
    beforeWrite("finishScan");
    return store.finishScan(...args);
  },
});

export const historyMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof codescanHistory>();
  return {
    ...actual,
    defaultHistoryPath: () => historyPath.value,
    openHistory: (path: string) => {
      const store = actual.openHistory(path);
      const scope: "central" | "report" = path === historyPath.value ? "central" : "report";
      const beforeWrite = (method: string): void => {
        recordHistoryWrite(scope, method);
      };
      return {
        ...store,
        ...storeWriteHooks(store, beforeWrite),
        close: () => {
          closeScopedStore(scope, store);
        },
      };
    },
  };
};

const noteDetectorCall = (path: string): void => {
  detectorControls.calls.push(path);
  if (detectorControls.stopAtPath === path) {
    detectorControls.signals.forEach((signal) => {
      process.emit(signal);
    });
  }
};

const scanOssItem = (item: { readonly path: string }): Promise<OssScanResult> => {
  noteDetectorCall(item.path);
  if (detectorControls.errorAtPath === item.path) {
    return Promise.resolve({
      status: "error" as const,
      code: "oss-fio-timeout",
    });
  }
  return Promise.resolve({
    status: "ok" as const,
    findings:
      item.path === "src/a.ts"
        ? (detectorFindings.value ?? [
            {
              kind: "person-name" as const,
              excerpt: "{{PERSON:1}}",
              span: { startLine: 1, endLine: 1 },
              confidence: "high" as const,
              detectorVersion: "oss@fixture",
            },
          ])
        : [],
  });
};

const scanPiItem = (item: {
  readonly path: string;
}): Promise<{ status: "ok"; findings: never[] }> => {
  noteDetectorCall(item.path);
  return Promise.resolve({ status: "ok" as const, findings: [] });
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
    scan: ({ item }: { readonly item: { readonly path: string } }) => scanOssItem(item),
  }),
  // Full-mode Pi without a child process: every eligible file checks
  // clean, so the report bridge sees real per-path Pi states.
  createPiDetector: () => ({
    id: "pi",
    version: "pi@fixture",
    scan: ({ item }: { readonly item: { readonly path: string } }) => scanPiItem(item),
  }),
});

export const detectorsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof codescanDetectors>();
  return { ...actual, ...mockDetectors() };
};
export const preflightMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
): Promise<Record<string, unknown>> => {
  const actual = await importOriginal<typeof preflightModule>();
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
  const actual = await importOriginal<typeof reportPathsModule>();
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

function recordHistoryWrite(scope: "central" | "report", method: string): void {
  const event = `${scope}.${method}`;
  historyControls.events.push(event);
  if (historyControls.closedScopes.includes(scope)) {
    historyControls.writesAfterClose.push(event);
  }
  if (historyControls.failAt === event) {
    throw new Error(`injected ${event}`);
  }
}

function closeScopedStore(scope: "central" | "report", store: HistoryStore): void {
  historyControls.events.push(`${scope}.close`);
  historyControls.closedScopes.push(scope);
  store.close();
  if (historyControls.failCloseScope === scope) {
    throw new Error(`injected ${scope}.close`);
  }
}
