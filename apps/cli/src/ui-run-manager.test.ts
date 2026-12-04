import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Detector, DetectorId } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";
import type { UiProgressEvent } from "./ui-dto.js";
import { createUiDriftProbe, createUiRunManager } from "./ui-run-manager.js";
import type { TrackedManifestEntry } from "./ui-run-operations.js";
import type { BuiltDetectors, DetectorsInput } from "./wire-detectors.js";

// The built viewer is not a test input: without this the real-scan tests fail
// in a clean worktree where @codescan/viewer has not been built yet.
vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<script>__REPORT_JSON__</script>"),
}));

// These manager tests share a synthetic, already-resolved provider.
vi.mock("./ui-streams.js", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./ui-streams.js")>();
  return {
    ...mod,
    resolveUiInput: async (
      ...args: Parameters<typeof mod.resolveUiInput>
    ): Promise<Awaited<ReturnType<typeof mod.resolveUiInput>>> => {
      const input = await mod.resolveUiInput(...args);
      return {
        ...input,
        config: { ...input.config, piProvider: TEST_PI_PROVIDER },
      };
    },
  };
});

/** Real scans: seconds on a loaded CI container, not the default 5 s. */
const REAL_SCAN_TIMEOUT_MS = 30_000;

const GIT_COMMAND = "/usr/bin/git";

const resources: {
  readonly roots: string[];
  readonly stores: ReturnType<typeof openHistory>[];
} = { roots: [], stores: [] };

const deferred = (): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} => {
  const state: { resolve?: () => void } = {};
  return {
    promise: new Promise((resolve) => {
      state.resolve = resolve;
    }),
    resolve: () => state.resolve?.(),
  };
};

const createRepo = async (
  files: readonly string[] = ["source.ts"],
): Promise<{
  readonly root: string;
  readonly historyPath: string;
  readonly repo: string;
  readonly store: ReturnType<typeof openHistory>;
}> => {
  const root = await mkdtemp(join(tmpdir(), "code-scanner-ui-run-"));
  const repo = join(root, "repo");
  await mkdir(repo);
  for (const file of files) {
    await writeFile(
      join(repo, file),
      file === "source.ts" ? "const safe = true;\n" : "",
    );
  }
  execFileSync(GIT_COMMAND, ["init", "--quiet"], { cwd: repo });
  execFileSync(GIT_COMMAND, ["config", "user.email", "test@example.invalid"], {
    cwd: repo,
  });
  execFileSync(GIT_COMMAND, ["config", "user.name", "Test"], { cwd: repo });
  if (files.length > 0) {
    execFileSync(GIT_COMMAND, ["add", ...files], { cwd: repo });
  }
  execFileSync(
    GIT_COMMAND,
    ["commit", "--quiet", "--allow-empty", "-m", "fixture"],
    {
      cwd: repo,
    },
  );
  await writeFile(
    join(repo, "code-scanner.config.json"),
    JSON.stringify({ cache: { dir: join(root, "cache") } }),
  );
  const historyPath = join(root, "history.db");
  const store = openHistory(historyPath);
  resources.roots.push(root);
  resources.stores.push(store);
  return { root, historyPath, repo, store };
};

const builder =
  (
    onScan?: (id: DetectorId, path: string) => void,
    scanImpl?: Detector["scan"],
  ): ((input: DetectorsInput) => BuiltDetectors) =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id: id,
      version: `${id}@test-v1`,
      scan:
        scanImpl ??
        (({ item }) => {
          onScan?.(id, item.path);
          return Promise.resolve({ status: "ok", findings: [] });
        }),
    })),
    close: () => Promise.resolve(),
  });

const env = (): NodeJS.ProcessEnv => ({
  AGW_BASE_URL: "https://agw.example.invalid/v1",
  AGW_API_KEY: "sentinel-agw-key",
  AGW_USER_ID: "sentinel-agw-user",
  TEST_PI_API_KEY: "sentinel-pi-key",
});

const openLegacyJudgedScan = (
  store: ReturnType<typeof openHistory>,
  targetDir: string,
  id: string,
): void => {
  store.openScan({
    id,
    targetDir,
    streams: ["agw"],
    configHash: "legacy-config",
    reveal: false,
    total: 0,
    startedAt: 1000,
    request: {
      v: 1,
      streams: ["agw"],
      judge: "jev",
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "domains",
        roster: "roster",
        customSpecs: "specs",
      },
      detectors: ["jev@jev-latest+adapter-contract-1", "agw@1.0.0"],
    },
  });
  store.finishScan(id, "completed", { counts: { files: 0 } }, 2000);
};

const preflightDeps = {
  exec: () => Promise.resolve({ ok: true as const }),
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
};

const manifestHarness = () => {
  const entries = new Map<string, readonly TrackedManifestEntry[]>();
  return {
    entries,
    readTrackedManifest: (scanId: string) => entries.get(scanId),
    recordTrackedManifest: (
      scanId: string,
      tracked: readonly TrackedManifestEntry[],
    ) => entries.set(scanId, tracked),
    recordTrackedHashes: vi.fn(
      (_scanId: string, _hashes: readonly ManifestHashEntry[]) => undefined,
    ),
  };
};

interface ManifestHashEntry {
  readonly path: string;
  readonly sha256: string;
}

const openedScan = (id: string) => ({
  id,
  targetDir: "/repo",
  streams: ["agw"] as const,
  configHash: "config-fp",
  reveal: false,
  total: 10,
  startedAt: 1000,
});

describe("createUiRunManager foreign active-job progress", () => {
  afterEach(async () => {
    vi.useRealTimers();
    for (const store of resources.stores.splice(0)) store.close();
    await Promise.all(
      resources.roots
        .splice(0)
        .map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  it("rejects an export destination that is relative, the target, inside it, or its ancestor", async () => {
    const store = openHistory(":memory:");
    store.openScan(openedScan("export-scope"));
    const manager = createUiRunManager({ store, env: env() });
    for (const outDir of [
      "relative/out",
      "/repo",
      "/repo/report",
      "/repo/..",
    ]) {
      await expect(
        manager.exportReport("export-scope", outDir),
      ).rejects.toMatchObject({ code: "invalid-request" });
    }
    store.close();
  });

  it("reports a foreign stream-run over a terminal scan", () => {
    const store = openHistory(":memory:");
    store.openScan(openedScan("scan-remote"));
    store.updateProgress("scan-remote", 4, 10);
    store.finishScan("scan-remote", "completed", null, 2000);
    const owner = store.acquireRun("scan-remote", "foreign-owner", 45_000);
    expect(owner).toBe("foreign-owner");
    if (owner === undefined) throw new Error("expected the run lease");
    const runId = store.openStreamRun(
      "scan-remote",
      "pi",
      "pi@1",
      "stream-fp",
      { owner, startedAt: 3000, doneAtStart: 4 },
    );
    store.updateProgress("scan-remote", 5, 10, owner);

    const manager = createUiRunManager({ store });

    expect(manager.progress("scan-remote")).toMatchObject({
      done: 5,
      total: 10,
      phase: { name: "scan" },
    });
    expect(manager.progress("other-scan")).toBeUndefined();

    store.finishScanRun(runId, {
      owner,
      status: "completed",
      markStream: "pi",
    });
    store.releaseRun(owner);
    store.close();
    resources.stores.splice(resources.stores.indexOf(store), 1);
  });

  it("polls a foreign stream-run and emits its terminal event", async () => {
    vi.useFakeTimers({ now: 10_000 });
    const store = openHistory(":memory:", { now: () => Date.now() });
    store.openScan(openedScan("scan-sse"));
    store.finishScan("scan-sse", "stopped-deadline", null, 2000);
    const owner = store.acquireRun("scan-sse", "foreign-owner", 45_000);
    expect(owner).toBe("foreign-owner");
    if (owner === undefined) throw new Error("expected the run lease");
    const runId = store.openStreamRun("scan-sse", "agw", "agw@1", "stream-fp", {
      owner,
      doneAtStart: 4,
    });
    const manager = createUiRunManager({ store, pollIntervalMs: 25 });
    const events: UiProgressEvent[] = [];
    const unsubscribe = manager.subscribe("scan-sse", (event) => {
      events.push(event);
    });

    store.updateProgress("scan-sse", 5, 10, owner);
    await vi.advanceTimersByTimeAsync(25);
    store.updateProgress("scan-sse", 6, 10, owner);
    await vi.advanceTimersByTimeAsync(25);
    store.finishScanRun(runId, {
      owner,
      status: "completed",
      markStream: "agw",
    });
    store.releaseRun(owner);
    await vi.advanceTimersByTimeAsync(25);
    unsubscribe();

    expect(events.map(({ type }) => type)).toEqual([
      "progress",
      "progress",
      "done",
    ]);
    expect(events[0]?.data).toMatchObject({ done: 5, total: 10 });
    expect(events[1]?.data).toMatchObject({ done: 6, total: 10 });
    expect(events[2]?.data).toMatchObject({ status: "stopped-deadline" });
    store.close();
    resources.stores.splice(resources.stores.indexOf(store), 1);
  });

  it(
    "starts a background scan, writes safe metadata, and finishes history",
    async () => {
      const { root, historyPath, repo, store } = await createRepo();
      const manifest = manifestHarness();
      const pathsAtDispatch: (readonly TrackedManifestEntry[] | undefined)[] =
        [];
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        preflightDeps,
        buildDetectors: builder(undefined, () => {
          pathsAtDispatch.push(manifest.entries.values().next().value);
          return Promise.resolve({ status: "ok", findings: [] });
        }),
        ...manifest,
      });

      const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });

      await vi.waitFor(
        () => expect(store.getScan(id)?.status).toBe("completed"),
        { timeout: REAL_SCAN_TIMEOUT_MS },
      );
      const summary = store.getScan(id)?.summary;
      expect(summary).toMatchObject({
        pi: {
          piCoverage: { eligible: 0, selected: 0, checked: 0, calls: 0 },
          piProvenance: null,
        },
        timings: {
          piCallMs: 0,
        },
      });
      if (
        summary === null ||
        typeof summary !== "object" ||
        !("timings" in summary)
      ) {
        throw new Error("expected Pi report timings in scan history");
      }
      const timings = summary.timings;
      if (
        timings === null ||
        typeof timings !== "object" ||
        !("totalWallMs" in timings)
      ) {
        throw new Error("expected Pi report timings in scan history");
      }
      expect(typeof timings.totalWallMs).toBe("number");
      expect(store.files(id).map((file) => file.path)).toEqual(["source.ts"]);
      expect(JSON.stringify(store.getScan(id)?.request)).not.toContain(
        "sentinel-",
      );
      expect(store.lockState(id)).toBeUndefined();
      expect(manifest.entries.get(id)).toEqual([
        { path: "source.ts", mode: 0o10_0644 },
      ]);
      expect(pathsAtDispatch).toEqual([
        [{ path: "source.ts", mode: 0o10_0644 }],
      ]);
      const recordedHashes = manifest.recordTrackedHashes.mock.calls[0]?.[1];
      expect(recordedHashes).toHaveLength(1);
      expect(recordedHashes?.[0]?.path).toBe("source.ts");
      expect(typeof recordedHashes?.[0]?.sha256).toBe("string");
      const exported = await manager.exportReport(id);
      expect(
        exported.outDir.startsWith(
          `${await realpath(root)}/code-scanner-report-`,
        ),
      ).toBe(true);
      expect(exported.files).toContain("findings.json");
      expect(exported.files).toContain("summary.json");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("passes a FIO-only selection to the detector builder", async () => {
    const { historyPath, repo, store } = await createRepo();
    const selected: (readonly string[] | undefined)[] = [];
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: (input) => {
        selected.push(input.ossTools);
        return builder()(input);
      },
    });

    const { id } = await manager.start({
      targetDir: repo,
      streams: ["oss"],
      ossTools: ["fio"],
    });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );
    expect(selected).toEqual([["fio"]]);
  });

  it("persists an empty tracked-file manifest distinctly from a missing one", async () => {
    const { historyPath, repo, store } = await createRepo([]);
    const manifest = manifestHarness();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
      ...manifest,
    });

    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      {
        timeout: 5000,
      },
    );

    expect(manifest.entries.get(id)).toEqual([]);
    expect(manifest.readTrackedManifest(id)).toEqual([]);
  });

  it("rejects resuming a historical Jev-judged scan", async () => {
    const { historyPath, repo, store } = await createRepo();
    openLegacyJudgedScan(store, repo, "legacy-resume");
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
    });

    await expect(
      manager.start({
        targetDir: repo,
        streams: ["agw"],
        resumeFrom: "legacy-resume",
      }),
    ).rejects.toMatchObject({ code: "judge-deferred" });
  });

  it("rejects adding a stream to a historical Jev-judged scan", async () => {
    const { historyPath, repo, store } = await createRepo();
    openLegacyJudgedScan(store, repo, "legacy-add-stream");
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
    });

    await expect(
      manager.addStream("legacy-add-stream", { detectorId: "pi" }),
    ).rejects.toMatchObject({ code: "judge-deferred" });
  });

  it("stops an active detector and waits for its group to drain", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const scan: Detector["scan"] = async ({ signal }) => {
      started.resolve();
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return { status: "error", code: "test-aborted" };
    };
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(undefined, scan),
      ...manifest,
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await started.promise;

    await manager.stop(id);

    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
    expect(store.lockState(id)).toBeUndefined();
    expect(store.files(id)).toHaveLength(1);
  });

  it(
    "emits done when registered resume preparation fails",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const options = {
        store,
        historyPath,
        env: env(),
        preflightDeps,
        buildDetectors: builder(),
      };
      const initial = createUiRunManager(options);
      const { id } = await initial.start({ targetDir: repo, streams: ["agw"] });
      await vi.waitFor(() =>
        expect(store.getScan(id)?.status).toBe("completed"),
      );
      const probing = deferred();
      const release = deferred();
      const manager = createUiRunManager({
        ...options,
        preflightDeps: {
          ...preflightDeps,
          exec: async () => {
            probing.resolve();
            await release.promise;
            return {
              ok: false,
              reason: "failed",
              detail: "synthetic preflight failure",
            };
          },
        },
      });
      const resume = manager.start({
        targetDir: repo,
        streams: ["agw"],
        resumeFrom: id,
      });
      const rejected = expect(resume).rejects.toMatchObject({
        code: "preflight-failed",
      });
      await probing.promise;
      const events: UiProgressEvent[] = [];
      const unsubscribe = manager.subscribe(id, (event) => events.push(event));
      release.resolve();
      await rejected;
      unsubscribe();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "done",
        data: { status: "failed" },
      });
      expect(store.lockState(id)).toBeUndefined();
      await manager.shutdown();
      await initial.shutdown();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "shutdown prevents the next finish-skipped job after successful cleanup",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const cleaning = deferred();
      const release = deferred();
      const state = { retry: false };
      const retried: string[] = [];
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        preflightDeps,
        retryAttempts: 0,
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            scan: () => {
              if (state.retry) retried.push(id);
              return Promise.resolve(
                state.retry
                  ? { status: "ok", findings: [] }
                  : { status: "error", code: "synthetic-failure" },
              );
            },
          })),
          close: async () => {
            if (
              state.retry &&
              input.streams.length === 1 &&
              input.streams[0] === "agw"
            ) {
              cleaning.resolve();
              await release.promise;
            }
          },
        }),
      });
      const { id } = await manager.start({
        targetDir: repo,
        streams: ["oss", "agw"],
      });
      await vi.waitFor(() =>
        expect(store.getScan(id)?.status).toBe("completed"),
      );
      store.setStreamSkipped(id, ["oss", "agw"]);
      state.retry = true;
      await manager.finishSkipped(id);
      await cleaning.promise;
      const shutdown = manager.shutdown();
      release.resolve();
      await shutdown;
      expect(retried).toEqual(["agw"]);
      expect(
        store
          .scanRuns(id)
          .filter((run) => run.kind === "stream")
          .map((run) => run.streamKey),
      ).toEqual(["agw"]);
      expect(store.getScan(id)?.streamState?.skipped).toEqual(["oss"]);
      expect(store.lockState(id)).toBeUndefined();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("shutdown aborts a running scan and waits until its lease is released", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const scan: Detector["scan"] = async ({ signal }) => {
      started.resolve();
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return { status: "error", code: "test-aborted" };
    };
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(undefined, scan),
      ...manifest,
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await started.promise;

    await manager.shutdown();

    expect(store.getScan(id)?.status).toBe("stopped-manual");
    expect(store.lockState(id)).toBeUndefined();
  });

  it(
    "shutdown rejects after the bounded wait when a job never drains",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const manifest = manifestHarness();
      const started = deferred();
      // Ignores the abort signal: the job never leaves the map.
      const scan: Detector["scan"] = () => {
        started.resolve();
        return new Promise<never>(() => undefined);
      };
      // Each read advances the injected clock past the 30 s window, so
      // the test does not wait out the real window; a stuck clock is cut
      // off by the poll backstop instead of spinning forever.
      let now = 1000;
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        now: () => {
          const tick = now;
          now += 2000;
          return tick;
        },
        preflightDeps,
        buildDetectors: builder(undefined, scan),
        ...manifest,
      });
      await manager.start({ targetDir: repo, streams: ["agw"] });
      await started.promise;

      await expect(manager.shutdown()).rejects.toThrow(/still running/);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it.each([false, true])(
    "repeated tail retry restores completed stream results (added=%s)",
    async (added) => {
      const { root, historyPath, repo, store } = await createRepo([
        "source.ts",
        "b.ts",
        "checked.ts",
      ]);
      await writeFile(join(repo, "b.ts"), "export const b = 2;\n");
      await writeFile(
        join(repo, "checked.ts"),
        "export const checked = true;\n",
      );
      execFileSync(GIT_COMMAND, ["add", "b.ts", "checked.ts"], { cwd: repo });
      execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "second file"], {
        cwd: repo,
      });
      await writeFile(
        join(repo, "code-scanner.config.json"),
        JSON.stringify({ cache: { enabled: false, dir: join(root, "cache") } }),
      );
      const state = { round: 0 };
      const calls: string[] = [];
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        preflightDeps,
        retryAttempts: 0,
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            scan: ({ item }) => {
              if (id === "agw") calls.push(item.path);
              const failed =
                id === "agw" &&
                item.path !== "checked.ts" &&
                (state.round === 0 ||
                  (state.round === 1 && item.path === "b.ts"));
              return Promise.resolve(
                failed
                  ? { status: "error", code: "synthetic-failure" }
                  : { status: "ok", findings: [] },
              );
            },
          })),
          close: () => Promise.resolve(),
        }),
      });
      const { id } = await manager.start({
        targetDir: repo,
        streams: added ? ["oss"] : ["oss", "agw"],
      });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      if (added) {
        await manager.addStream(id, { detectorId: "agw" });
        await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      }
      state.round = 1;
      calls.length = 0;
      await manager.retryStream(id, { detectorId: "agw" });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      expect(calls.toSorted()).toEqual(["b.ts", "source.ts"]);
      state.round = 2;
      calls.length = 0;
      await manager.retryStream(id, { detectorId: "agw" });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      expect(calls).toEqual(["b.ts"]);
      expect(
        store.files(id).every((file) => file.streams.get("agw") === "checked"),
      ).toBe(true);
      await manager.shutdown();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("requires drift confirmation and restricts add-stream to saved paths", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const scanned: { readonly paths: string[] } = { paths: [] };
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder((_, path) => scanned.paths.push(path)),
      ...manifest,
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );
    await writeFile(join(repo, "source.ts"), "const changed = true;\n");
    await writeFile(join(repo, "added.ts"), "const newFile = true;\n");
    execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });

    await expect(
      manager.addStream(id, { detectorId: "pi" }),
    ).rejects.toMatchObject({ code: "head-drift" });
    expect(store.scanRuns(id)).toHaveLength(1);

    await manager.addStream(id, {
      detectorId: "pi",
      acknowledgeDrift: true,
    });
    await vi.waitFor(() => expect(store.scanRuns(id)).toHaveLength(2), {
      timeout: 5000,
    });
    await vi.waitFor(
      () => expect(store.scanRuns(id)[1]?.status).toBe("completed"),
      { timeout: 5000 },
    );

    expect(store.getScan(id)?.status).toBe("completed");
    expect(scanned.paths).toContain("source.ts");
    expect(scanned.paths).not.toContain("added.ts");
  });

  it("allows add-stream after a stopped scan and keeps the original path set", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const agwCalls = { value: 0 };
    const agwPaths: string[] = [];
    const ossPaths: string[] = [];
    const detectorPathSets: string[][] = [];
    const selectedOssTools: (readonly string[] | undefined)[] = [];
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      ...manifest,
      buildDetectors: (input) => {
        detectorPathSets.push([...input.trackedPaths].sort());
        if (input.streams.includes("oss"))
          selectedOssTools.push(input.ossTools);
        return {
          detectors: input.streams.map((id) => ({
            id: id,
            version: `${id}@test-v1`,
            scan: async ({ signal, item }) => {
              if (id === "agw") agwPaths.push(item.path);
              if (id === "agw" && agwCalls.value === 0) {
                agwCalls.value += 1;
                started.resolve();
                await new Promise<void>((resolve) => {
                  signal.addEventListener("abort", () => resolve(), {
                    once: true,
                  });
                });
                return { status: "error", code: "test-aborted" };
              }
              if (id === "oss") ossPaths.push(item.path);
              return { status: "ok", findings: [] };
            },
          })),
          close: () => Promise.resolve(),
        };
      },
    });

    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await started.promise;
    await manager.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      {
        timeout: 5000,
      },
    );

    await writeFile(join(repo, "added.ts"), "const newFile = true;\n");
    execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
    await manager.addStream(id, {
      detectorId: "oss",
      ossTools: ["gitleaks"],
      acknowledgeDrift: true,
    });
    await vi.waitFor(
      () => expect(store.scanRuns(id)[1]?.status).toBe("completed"),
      { timeout: 5000 },
    );

    expect(store.getScan(id)?.status).toBe("stopped-manual");
    expect(ossPaths).toEqual(["source.ts"]);
    expect(detectorPathSets).toEqual([
      ["source.ts"],
      ["source.ts"],
      ["source.ts"],
    ]);
    expect(selectedOssTools).toEqual([["gitleaks"]]);

    await expect(
      manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id }),
    ).rejects.toMatchObject({ code: "head-drift" });
    await manager.start({
      targetDir: repo,
      streams: ["agw"],
      resumeFrom: id,
      acknowledgeDrift: true,
    });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      {
        timeout: 5000,
      },
    );
    expect(agwPaths).toEqual(["source.ts", "source.ts"]);
  });

  it("resumes an interrupted run and reruns only unfinished groups", async () => {
    const { historyPath, repo, store } = await createRepo();
    await writeFile(join(repo, "zz-last.ts"), "const last = true;\n");
    execFileSync(GIT_COMMAND, ["add", "zz-last.ts"], { cwd: repo });
    execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "fixture2"], {
      cwd: repo,
    });
    const manifest = manifestHarness();
    const started = deferred();
    const blocked = { once: false };
    const agwPaths: string[] = [];
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      ...manifest,
      buildDetectors: builder(undefined, async ({ item, signal }) => {
        agwPaths.push(item.path);
        if (item.path === "zz-last.ts" && !blocked.once) {
          blocked.once = true;
          started.resolve();
          await new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          return { status: "error", code: "test-aborted" };
        }
        return { status: "ok", findings: [] };
      }),
    });

    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await started.promise;
    await vi.waitFor(() => expect(store.completedKeys(id).size).toBe(1), {
      timeout: 5000,
    });
    await manager.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
    // "source.ts" committed its group; "zz-last.ts" aborted without a key.
    expect(store.completedKeys(id).size).toBe(1);
    expect([...agwPaths].sort()).toEqual(["source.ts", "zz-last.ts"]);

    // The resume run is killed right after reopening — stale heartbeat,
    // an open run row and committed keys, all via production writes.
    const dead = openHistory(historyPath, { now: () => 1000 });
    resources.stores.push(dead);
    const deadToken = dead.acquireRun(id, "dead-owner", 45_000);
    if (deadToken === undefined) throw new Error("expected the run lease");
    dead.resumeScan(id, { owner: deadToken });
    expect(store.getScan(id)?.status).toBe("running");

    agwPaths.length = 0;
    await manager.start({
      targetDir: repo,
      streams: ["agw"],
      resumeFrom: id,
    });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );

    // The committed group was not re-called; only the unfinished one ran.
    expect(agwPaths).toEqual(["zz-last.ts"]);
    const runs = store.scanRuns(id);
    expect(runs.map((run) => run.status)).toEqual([
      "stopped-manual",
      "failed",
      "completed",
    ]);
    expect(runs[1]?.detail).toEqual({ interrupted: "owner-lease-stale" });
    expect(store.files(id)).toHaveLength(2);
    expect(store.lockState(id)).toBeUndefined();
  });

  it("recomputes a resumed C8 scan whose fingerprint changed, in the same scan", async () => {
    const { historyPath, repo, store } = await createRepo();
    await writeFile(join(repo, "zz-last.ts"), "const last = true;\n");
    execFileSync(GIT_COMMAND, ["add", "zz-last.ts"], { cwd: repo });
    execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "fixture2"], {
      cwd: repo,
    });
    const started = deferred();
    const blocked = { once: false };
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      ...manifestHarness(),
      buildDetectors: builder(undefined, async ({ item, signal }) => {
        if (item.path === "zz-last.ts" && !blocked.once) {
          blocked.once = true;
          started.resolve();
          await new Promise<void>((resolve) => {
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          return { status: "error", code: "test-aborted" };
        }
        return { status: "ok", findings: [] };
      }),
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await started.promise;
    await vi.waitFor(() => expect(store.completedKeys(id).size).toBe(1), {
      timeout: 5000,
    });
    await manager.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
    // Age the stored fingerprint: a C8 snapshot recorded under another hash.
    const raw = new DatabaseSync(historyPath);
    raw
      .prepare(
        "UPDATE scans SET config_hash = 'old-hash', request_json = json_set(request_json, '$.piMode', 'full', '$.piTriageThreshold', 0.5) WHERE id = ?",
      )
      .run(id);
    raw.close();
    expect(store.getScan(id)?.configHash).toBe("old-hash");

    await manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );

    // Stored results are not applied: the committed group is emitted again
    // under the new fingerprint (the content cache may still answer the
    // detector), while the old run keeps its key and fingerprint.
    const newHash = store.getScan(id)?.configHash ?? "";
    expect(newHash).not.toBe("old-hash");
    expect(
      store.completedKeysForStream(id, "agw", { inputFp: newHash }).size,
    ).toBe(2);
    const runs = store.scanRuns(id);
    expect(runs).toHaveLength(2);
    expect(runs.at(-1)?.inputFp).toBe(newHash);
  });

  it("refuses resume and add-stream of a pre-default scan whose only drift is the pi +batch suffix", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    // The builder's pi version models the identity of the binary that
    // recorded the scan (per-file) versus the current default-on build.
    const piSuffix = { value: "" };
    const started = deferred();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      ...manifest,
      buildDetectors: (input) => ({
        detectors: input.streams.map((id) => ({
          id,
          version: `${id}@test-v1${id === "pi" ? piSuffix.value : ""}`,
          scan: async ({ signal }) => {
            started.resolve();
            await new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => resolve(), {
                once: true,
              });
            });
            return { status: "error" as const, code: "test-aborted" };
          },
        })),
        close: () => Promise.resolve(),
      }),
    });

    const { id } = await manager.start({
      targetDir: repo,
      streams: ["pi", "agw"],
    });
    await started.promise;
    await manager.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
    const before = store.getScan(id);
    expect(before?.request?.detectors).toContain("pi@test-v1");

    // Switching to the default-on +batch identity must refuse — not
    // silently recompute inside the stored scan.
    piSuffix.value = "+batch";
    await expect(
      manager.start({
        targetDir: repo,
        streams: ["pi", "agw"],
        resumeFrom: id,
      }),
    ).rejects.toMatchObject({ code: "resume-mismatch" });
    await expect(
      manager.start({
        targetDir: repo,
        streams: ["pi", "agw"],
        resumeFrom: id,
      }),
    ).rejects.toThrow(/--no-pi-batch/);
    await expect(manager.addStream(id, { detectorId: "oss" })).rejects.toThrow(
      /--no-pi-batch/,
    );
    await expect(
      manager.addStream(id, { detectorId: "oss" }),
    ).rejects.toMatchObject({ code: "resume-mismatch" });

    // The stored scan keeps its rows and identity — no silent rebase.
    const after = store.getScan(id);
    expect(after?.configHash).toBe(before?.configHash);
    expect(after?.request).toEqual(before?.request);
    expect(after?.status).toBe("stopped-manual");
  });

  it(
    "discovers the pinned gate for Pi added to an OSS-only scan",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const calls = { gate: [] as string[], pi: [] as string[] };
      const manager = createUiRunManager({
        store,
        historyPath,
        env: { ...env(), CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8099" },
        warn: () => undefined,
        preflightDeps,
        inputDeps: {
          piGateProbe: () =>
            Promise.resolve({
              status: "up",
              models: [{ name: "kev-latest", run: "route-test@rev-test" }],
            }),
          trustedConfig: {
            piGate: {
              modelRevision: "rev-test",
              routeFingerprint: "route-test",
            },
          },
        },
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            scan: ({ item }) => {
              if (id === "pi") calls.pi.push(item.path);
              return Promise.resolve({ status: "ok", findings: [] });
            },
          })),
          ...(input.piGate === undefined
            ? {}
            : {
                piGate: {
                  version: "pi-gate@test",
                  concurrency: 1,
                  timeoutMs: 1000,
                  classify: ({ path }) => {
                    calls.gate.push(path);
                    return Promise.resolve({ status: "scored", score: 0 });
                  },
                },
              }),
          close: () => Promise.resolve(),
        }),
      });
      const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      await manager.addStream(id, { detectorId: "pi" });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      expect(calls.gate).toEqual(["source.ts"]);
      expect(calls.pi).toEqual([]);
      expect(store.files(id)[0]?.piStatus).toBe("not-selected");
      await manager.shutdown();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it("refuses to resume a pre-gate scan once the classifier gate resolves on", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const makeManager = (
      env: NodeJS.ProcessEnv,
      inputDeps?: Parameters<typeof createUiRunManager>[0]["inputDeps"],
    ) =>
      createUiRunManager({
        store,
        historyPath,
        env,
        preflightDeps,
        ...manifest,
        ...(inputDeps === undefined ? {} : { inputDeps }),
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            scan: async ({ signal }) => {
              started.resolve();
              await new Promise<void>((resolve) => {
                signal.addEventListener("abort", () => resolve(), {
                  once: true,
                });
              });
              return { status: "error" as const, code: "test-aborted" };
            },
          })),
          ...(input.piGate === undefined
            ? {}
            : {
                piGate: {
                  version: "pi-gate@1:test-v1",
                  concurrency: 1,
                  timeoutMs: 1000,
                  classify: () =>
                    Promise.resolve({
                      status: "error" as const,
                      code: "probe",
                    }),
                },
              }),
          close: () => Promise.resolve(),
        }),
      });

    // A scan recorded under the pre-default binary — its hash carries no
    // gate block.
    const plain = makeManager(env());
    const { id } = await plain.start({
      targetDir: repo,
      streams: ["pi", "agw"],
    });
    await started.promise;
    await plain.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
    const before = store.getScan(id);

    // The same request on a build where the env address + pinned
    // deployment resolves the gate on — the only drift is the default.
    const gated = makeManager(
      { ...env(), CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8099" },
      {
        piGateProbe: () =>
          Promise.resolve({
            status: "up" as const,
            models: [{ name: "kev-latest", run: "route-test@rev-test" }],
          }),
        trustedConfig: {
          piGate: {
            modelRevision: "rev-test",
            routeFingerprint: "route-test",
          },
        },
      },
    );
    await expect(
      gated.start({
        targetDir: repo,
        streams: ["pi", "agw"],
        resumeFrom: id,
      }),
    ).rejects.toMatchObject({ code: "resume-mismatch" });
    await expect(
      gated.start({
        targetDir: repo,
        streams: ["pi", "agw"],
        resumeFrom: id,
      }),
    ).rejects.toThrow(/--no-pi-gate/);
    await expect(gated.addStream(id, { detectorId: "oss" })).rejects.toThrow(
      /--no-pi-gate/,
    );

    // The stored scan keeps its rows and identity — no silent rebase.
    const after = store.getScan(id);
    expect(after?.configHash).toBe(before?.configHash);
    expect(after?.request).toEqual(before?.request);
    expect(after?.status).toBe("stopped-manual");

    // The explicit opt-out restores the stored identity byte-for-byte:
    // the same scan resumes even while the env address is present.
    const optOut = makeManager(
      { ...env(), CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8099" },
      { trustedConfig: { piGate: false } },
    );
    const resumed = await optOut.start({
      targetDir: repo,
      streams: ["pi", "agw"],
      resumeFrom: id,
    });
    expect(resumed.id).toBe(id);
    await optOut.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
  });

  it("refuses to resume a gated scan without the classifier gate", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const pinnedPi = {
      providerId: "relay",
      modelId: "kev-4b",
      modelRevision: "rev-test",
      routeFingerprint: "route-test",
      detectorVersion: "pi@test-v1",
      contractVersion: "pi-review-v1",
    } as const;
    const makeManager = (
      processEnv: NodeJS.ProcessEnv,
      inputDeps?: Parameters<typeof createUiRunManager>[0]["inputDeps"],
    ) =>
      createUiRunManager({
        store,
        historyPath,
        env: processEnv,
        preflightDeps,
        ...manifest,
        ...(inputDeps === undefined ? {} : { inputDeps }),
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            ...(id === "pi" && input.piGate !== undefined
              ? { piReviewProvenance: pinnedPi }
              : {}),
            scan: async ({ signal }) => {
              started.resolve();
              await new Promise<void>((resolve) => {
                signal.addEventListener("abort", () => resolve(), {
                  once: true,
                });
              });
              return { status: "error" as const, code: "test-aborted" };
            },
          })),
          ...(input.piGate === undefined
            ? {}
            : {
                piGate: {
                  version: "pi-gate@1:test-v1",
                  concurrency: 1,
                  timeoutMs: 1000,
                  classify: () =>
                    Promise.resolve({
                      status: "error" as const,
                      code: "probe",
                    }),
                },
              }),
          close: () => Promise.resolve(),
        }),
      });

    // A CLI-style interrupted run: pinned pi provenance + a pinned gate
    // deployment — the request snapshot records the gate identity.
    const gated = makeManager(
      { ...env(), CODE_SCANNER_PI_GATE_URL: "http://127.0.0.1:8099" },
      {
        piGateProbe: () =>
          Promise.resolve({
            status: "up" as const,
            models: [{ name: "kev-latest", run: "route-test@rev-test" }],
          }),
        trustedConfig: {
          piGate: {
            modelRevision: "rev-test",
            routeFingerprint: "route-test",
          },
        },
      },
    );
    const { id } = await gated.start({
      targetDir: repo,
      streams: ["pi", "agw"],
    });
    await started.promise;
    await gated.stop(id);
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("stopped-manual"),
      { timeout: 5000 },
    );
    const before = store.getScan(id);

    // A UI resume resolves no --config: the pi pins and the gate are both
    // gone. Losing the pins alone would qualify for the versioned rebase
    // — but the gate change must refuse instead of rewriting identity.
    const ungated = makeManager(env());
    await expect(
      ungated.start({
        targetDir: repo,
        streams: ["pi", "agw"],
        resumeFrom: id,
      }),
    ).rejects.toMatchObject({ code: "resume-mismatch" });
    await expect(
      ungated.start({
        targetDir: repo,
        streams: ["pi", "agw"],
        resumeFrom: id,
      }),
    ).rejects.toThrow(/classifier gate/);

    // The stored scan keeps its rows and identity — no silent rebase,
    // no extra run.
    const after = store.getScan(id);
    expect(after?.configHash).toBe(before?.configHash);
    expect(after?.request).toEqual(before?.request);
    expect(after?.status).toBe("stopped-manual");
    expect(store.scanRuns(id)).toHaveLength(1);
  });

  it("refuses a repeated pi add-stream whose interrupted run predates the +batch default", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    // The builder's pi version models the identity of the binary that
    // recorded the stream run (per-file) versus the current default-on
    // build; the base scan itself never ran pi, so the scan-level
    // fingerprint check does not fire — the stream-level one must.
    const piSuffix = { value: "" };
    const started = deferred();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      ...manifest,
      buildDetectors: (input) => ({
        detectors: input.streams.map((id) => ({
          id,
          version: `${id}@test-v1${id === "pi" ? piSuffix.value : ""}`,
          scan: async ({ signal }) => {
            if (id === "pi") {
              started.resolve();
              await new Promise<void>((resolve) => {
                signal.addEventListener("abort", () => resolve(), {
                  once: true,
                });
              });
              return { status: "error" as const, code: "test-aborted" };
            }
            return { status: "ok" as const, findings: [] };
          },
        })),
        close: () => Promise.resolve(),
      }),
    });

    const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );

    // The pre-default binary's pi add-stream was interrupted mid-run.
    await manager.addStream(id, { detectorId: "pi" });
    await started.promise;
    await manager.stop(id);
    await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined(), {
      timeout: 5000,
    });
    const interrupted = store
      .scanRuns(id)
      .find((run) => run.streamKey === "pi");
    expect(interrupted?.detectorFp).toBe("pi@test-v1");
    expect(interrupted?.status).not.toBe("completed");

    // Under the +batch default the retried stream refuses with the same
    // opt-out hint a resume refusal carries — not a bare fingerprint
    // mismatch.
    piSuffix.value = "+batch";
    await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toThrow(
      /--no-pi-batch/,
    );
    await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toThrow(
      /new scan/,
    );
    expect(store.scanRuns(id)).toHaveLength(2);
  });

  it("refuses to resume a scan whose lease is alive elsewhere", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );

    // A live foreign owner holds the lease and an open run on this scan.
    const live = openHistory(historyPath);
    resources.stores.push(live);
    const liveToken = live.acquireRun(id, "live-owner", 45_000);
    if (liveToken === undefined) throw new Error("expected the run lease");
    live.resumeScan(id, { owner: liveToken });

    await expect(
      manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id }),
    ).rejects.toMatchObject({ code: "scan-already-running" });
    // The live run is untouched: still running, still two run rows.
    expect(store.getScan(id)?.status).toBe("running");
    expect(store.scanRuns(id)).toHaveLength(2);
  });

  it(
    "exports a Pi run with read-phase exclusions before and after a stream add",
    async () => {
      const { root, historyPath, repo, store } = await createRepo();
      // A NUL byte makes blob.bin a binary pseudo-group; link.ts is a
      // tracked symlink cut before any detector. Committed, so the
      // stream added later sees no drift.
      await writeFile(join(repo, "blob.bin"), Buffer.from([0x50, 0x00, 0x51]));
      await symlink("source.ts", join(repo, "link.ts"));
      execFileSync(GIT_COMMAND, ["add", "blob.bin", "link.ts"], { cwd: repo });
      execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "exclusions"], {
        cwd: repo,
      });
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        preflightDeps,
        buildDetectors: builder(),
      });
      const excluded = {
        piStatus: "technical-skip",
        piReason: "file-excluded",
      };
      const expectExcludedRows = (id: string): void => {
        expect(
          store.files(id).filter(({ path }) => path !== "source.ts"),
        ).toEqual([
          expect.objectContaining({
            path: "blob.bin",
            skipReason: "binary",
            ...excluded,
          }),
          expect.objectContaining({
            path: "link.ts",
            skipReason: "symlink",
            ...excluded,
          }),
        ]);
      };

      const { id } = await manager.start({ targetDir: repo, streams: ["pi"] });
      await vi.waitFor(
        () => expect(store.getScan(id)?.status).toBe("completed"),
        { timeout: REAL_SCAN_TIMEOUT_MS },
      );
      expectExcludedRows(id);
      const exportedBefore = await manager.exportReport(
        id,
        join(root, "export-before"),
      );
      expect(exportedBefore.files).toContain("summary.json");

      // A stream added without Pi re-reads the target; the stored Pi
      // state of the excluded rows survives (spec dashboard-history).
      await manager.addStream(id, { detectorId: "agw" });
      await vi.waitFor(
        () => expect(store.scanRuns(id)[1]?.status).toBe("completed"),
        { timeout: REAL_SCAN_TIMEOUT_MS },
      );
      expectExcludedRows(id);
      const exportedAfter = await manager.exportReport(
        id,
        join(root, "export-after"),
      );
      expect(exportedAfter.files).toContain("summary.json");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("dashboard drift probe", () => {
  afterEach(async () => {
    for (const store of resources.stores.splice(0)) store.close();
    await Promise.all(
      resources.roots
        .splice(0)
        .map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  it("compares live tracked paths against the original scan manifest", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      {
        timeout: 5000,
      },
    );
    await writeFile(join(repo, "source.ts"), "const changed = true;\n");
    await writeFile(join(repo, "added.ts"), "const added = true;\n");
    execFileSync(GIT_COMMAND, ["add", "added.ts"], { cwd: repo });
    const scan = store.getScan(id);
    if (scan === undefined) throw new Error("expected the scan record");

    await expect(createUiDriftProbe(store)(scan)).resolves.toMatchObject({
      headThen: scan.headSha,
      headNow: scan.headSha,
      filesAdded: 1,
      filesRemoved: 0,
      filesModified: 1,
    });
  });

  it("fails closed when a legacy scan has no tracked-file manifest", async () => {
    const store = openHistory(":memory:");
    store.openScan(openedScan("legacy"));
    const scan = store.getScan("legacy");
    if (scan === undefined) throw new Error("expected the scan record");

    await expect(createUiDriftProbe(store)(scan)).rejects.toMatchObject({
      code: "invalid-request",
      details: { reason: "original-file-set-unavailable" },
    });
    store.close();
  });

  it("does not pass an outside file through a confirmed parent-symlink drift", async () => {
    const { historyPath, repo, root, store } = await createRepo();
    await mkdir(join(repo, "nested"));
    await writeFile(join(repo, "nested", "safe.ts"), "const safe = true;\n");
    execFileSync(GIT_COMMAND, ["add", "nested/safe.ts"], { cwd: repo });
    execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "nested fixture"], {
      cwd: repo,
    });
    const outside = join(root, "outside");
    const externalContent = "EXTERNAL_CONTENT_MUST_NOT_BE_READ";
    await mkdir(outside);
    await writeFile(join(outside, "safe.ts"), externalContent);
    const receivedText: string[] = [];
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: (input) => ({
        detectors: input.streams.map((id) => ({
          id,
          version: `${id}@test-v1`,
          scan: ({ item }) => {
            receivedText.push(item.text);
            return Promise.resolve({ status: "ok", findings: [] });
          },
        })),
        close: () => Promise.resolve(),
      }),
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      {
        timeout: 5000,
      },
    );
    receivedText.length = 0;
    await rm(join(repo, "nested"), { recursive: true, force: true });
    await symlink(outside, join(repo, "nested"), "dir");

    await manager.addStream(id, {
      detectorId: "pi",
      acknowledgeDrift: true,
    });
    await vi.waitFor(
      () => expect(store.scanRuns(id)[1]?.status).toBe("completed"),
      { timeout: 5000 },
    );

    expect(receivedText).not.toContain(externalContent);
  });

  it("admits exactly one of two concurrent add-stream confirmations for the same stream", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manager = createUiRunManager({
      store,
      historyPath,
      env: env(),
      preflightDeps,
      buildDetectors: builder(),
      ...manifestHarness(),
    });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => expect(store.getScan(id)?.status).toBe("completed"),
      { timeout: 5000 },
    );

    const outcomes = await Promise.allSettled([
      manager.addStream(id, { detectorId: "pi" }),
      manager.addStream(id, { detectorId: "pi" }),
    ]);
    await vi.waitFor(
      () => expect(store.scanRuns(id)[1]?.status).toBe("completed"),
      { timeout: 5000 },
    );

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(rejected).toHaveLength(1);
    // The synchronous run lock in openAddJob turns the loser away (HTTP 409)
    // before stream-present can be evaluated, so no duplicate run is recorded.
    expect(rejected[0]?.reason).toMatchObject({ code: "scan-already-running" });
    expect(store.scanRuns(id)).toHaveLength(2);
  });
});
