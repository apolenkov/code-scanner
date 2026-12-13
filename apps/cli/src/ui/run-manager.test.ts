import { execFileSync } from "node:child_process";
import { mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  builder,
  cleanupRuns,
  createRepo,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
  REAL_SCAN_TIMEOUT_MS,
  resources,
} from "../test-utils/ui-run-manager.fixture.js";
import type { UiProgressEvent } from "./dto.js";
import { createUiDriftProbe, createUiRunManager } from "./run-manager.js";
import type { TrackedManifestEntry } from "./run-operations.js";

vi.mock("../viewer-template.js", async () =>
  (
    await import("../test-utils/ui-run-manager-mocks.fixture.js")
  ).viewerTemplateMock(),
);
vi.mock("./streams.js", async (importOriginal) =>
  (await import("../test-utils/ui-run-manager-mocks.fixture.js")).streamsMock(
    importOriginal,
  ),
);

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
  afterEach(cleanupRuns);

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
