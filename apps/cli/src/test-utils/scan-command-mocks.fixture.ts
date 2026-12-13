export const historyPath = { value: "" };

export const preflightGate = {
  wait: undefined as (() => Promise<void>) | undefined,
  bypass: false,
};

export const historyControls = {
  failAt: undefined as string | undefined,
  events: [] as string[],
  closedScopes: [] as string[],
  writesAfterClose: [] as string[],
  failCloseScope: undefined as string | undefined,
};

export const detectorControls = {
  calls: [] as string[],
  stopAtPath: undefined as string | undefined,
  /** Path whose scan fails with oss-fio-timeout, before any stop signal. */
  errorAtPath: undefined as string | undefined,
  /** Signals the detector delivers, in order, when it reaches stopAtPath. */
  signals: ["SIGINT"] as ("SIGINT" | "SIGTERM" | "SIGHUP")[],
  emergencyCleanups: [] as string[],
};

export const reportPathRace = {
  ancestor: undefined as string | undefined,
  target: undefined as string | undefined,
};

export const historyMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
) => {
  const actual = await importOriginal<typeof import("@codescan/history")>();
  return {
    ...actual,
    defaultHistoryPath: () => historyPath.value,
    openHistory: (path: string) => {
      const store = actual.openHistory(path);
      const scope = path === historyPath.value ? "central" : "report";
      const beforeWrite = (method: string): void => {
        const event = `${scope}.${method}`;
        historyControls.events.push(event);
        if (historyControls.closedScopes.includes(scope)) {
          historyControls.writesAfterClose.push(event);
        }
        if (historyControls.failAt === event) {
          throw new Error(`injected ${event}`);
        }
      };
      return {
        ...store,
        updateProgress: (...args: Parameters<typeof store.updateProgress>) => {
          beforeWrite("updateProgress");
          return store.updateProgress(...args);
        },
        recordGroup: (...args: Parameters<typeof store.recordGroup>) => {
          beforeWrite("recordGroup");
          store.recordGroup(...args);
        },
        recordManifest: (...args: Parameters<typeof store.recordManifest>) => {
          beforeWrite("recordManifest");
          store.recordManifest(...args);
        },
        recordManifestHashes: (
          ...args: Parameters<typeof store.recordManifestHashes>
        ) => {
          beforeWrite("recordManifestHashes");
          store.recordManifestHashes(...args);
        },
        recordReadVerdicts: (
          ...args: Parameters<typeof store.recordReadVerdicts>
        ) => {
          beforeWrite("recordReadVerdicts");
          store.recordReadVerdicts(...args);
        },
        finishScan: (...args: Parameters<typeof store.finishScan>) => {
          beforeWrite("finishScan");
          return store.finishScan(...args);
        },
        close: () => {
          historyControls.events.push(`${scope}.close`);
          historyControls.closedScopes.push(scope);
          store.close();
          if (historyControls.failCloseScope === scope) {
            throw new Error(`injected ${scope}.close`);
          }
        },
      };
    },
  };
};

export const detectorsMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
) => {
  const actual = await importOriginal<typeof import("@codescan/detectors")>();
  return {
    ...actual,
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
      scan: ({ item }: { readonly item: { readonly path: string } }) => {
        detectorControls.calls.push(item.path);
        if (detectorControls.stopAtPath === item.path) {
          for (const signal of detectorControls.signals) process.emit(signal);
        }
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
      },
    }),
    // Full-mode Pi without a child process: every eligible file checks
    // clean, so the report bridge sees real per-path Pi states.
    createPiDetector: () => ({
      id: "pi",
      version: "pi@fixture",
      scan: ({ item }: { readonly item: { readonly path: string } }) => {
        detectorControls.calls.push(item.path);
        if (detectorControls.stopAtPath === item.path) {
          for (const signal of detectorControls.signals) process.emit(signal);
        }
        return Promise.resolve({ status: "ok" as const, findings: [] });
      },
    }),
  };
};

export const preflightMock = async (
  importOriginal: <M = unknown>() => Promise<M>,
) => {
  const actual = await importOriginal<typeof import("../preflight.js")>();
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
) => {
  const actual = await importOriginal<typeof import("../report-paths.js")>();
  const { symlink: createSymlink } = await import("node:fs/promises");
  return {
    ...actual,
    canonicalizeReportPath: async (path: string) => {
      const canonicalPath = await actual.canonicalizeReportPath(path);
      if (
        reportPathRace.ancestor !== undefined &&
        reportPathRace.target !== undefined
      ) {
        await createSymlink(
          reportPathRace.target,
          reportPathRace.ancestor,
          "dir",
        );
        reportPathRace.ancestor = undefined;
        reportPathRace.target = undefined;
      }
      return canonicalPath;
    },
  };
};

export const viewerTemplateMock = () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
});
