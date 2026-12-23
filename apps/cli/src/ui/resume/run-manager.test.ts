import { realpath, rm, symlink } from "node:fs/promises";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import {
  cleanupRuns,
  createRepo,
  env,
  manifestHarness,
  REAL_SCAN_TIMEOUT_MS,
} from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createUiDriftProbe, createUiRunManager } from "./run-manager.js";
import {
  expectBackgroundSummary,
  pollForeignRun,
  prepareForeignPollingScan,
  prepareRemoteProgressScan,
  startBackgroundScan,
  startEmptyManifestScan,
  startFioSelectionScan,
} from "./run-manager-test/run-manager-lifecycle.fixture.js";
import {
  baseManagerOptions,
  disposeTestStore,
  openedScan,
  openLegacyJudgedScan,
} from "./run-manager-test/scan-history.fixture.js";
import {
  EXTERNAL_CONTENT,
  prepareDriftedScan,
  startParentSymlinkScan,
} from "./run-manager-test/scan-safety.fixture.js";

vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).viewerTemplateMock(),
);

vi.mock("../streams/streams.js", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).streamsMock(
    importOriginal,
  ),
);

afterEach(cleanupRuns);

describe("export report destination scope", () => {
  it("rejects an export destination that is relative, the target, inside it, or its ancestor", async () => {
    const store = openHistory(":memory:");
    store.openScan(openedScan("export-scope"));
    const manager = createUiRunManager({ store, env: env() });
    await forEachSequential(
      ["relative/out", "/repo", "/repo/report", "/repo/.."],
      async (outDir) => {
        await expect(manager.exportReport("export-scope", outDir)).rejects.toMatchObject({
          code: "invalid-request",
        });
      },
    );
    store.close();
  });
});

describe("createUiRunManager foreign stream-run progress", () => {
  it("reports a foreign stream-run over a terminal scan", () => {
    const { store, manager, owner, runId } = prepareRemoteProgressScan();
    expect(owner).toBe("foreign-owner");
    expect(manager.progress("scan-remote")).toMatchObject({
      done: 5,
      total: 10,
      phase: { name: "scan" },
    });
    expect(manager.progress("other-scan")).toBeUndefined();
    store.finishScanRun(runId, { owner, status: "completed", markStream: "pi" });
    store.releaseRun(owner);
    disposeTestStore(store);
  });

  it("polls a foreign stream-run and emits its terminal event", async () => {
    const { store, owner, runId } = prepareForeignPollingScan();
    expect(owner).toBe("foreign-owner");
    const events = await pollForeignRun(store, owner, runId);
    expect(events.map(({ type }) => type)).toEqual(["progress", "progress", "done"]);
    expect(events[0]?.data).toMatchObject({ done: 5, total: 10 });
    expect(events[1]?.data).toMatchObject({ done: 6, total: 10 });
    expect(events[2]?.data).toMatchObject({ status: "stopped-deadline" });
    disposeTestStore(store);
  });
});

describe("background scan history", () => {
  it(
    "starts a background scan and records Pi summary and timings",
    async () => {
      const { store, id } = await startBackgroundScan();
      expectBackgroundSummary(store, id);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "writes safe metadata and the tracked-file manifest for a background scan",
    async () => {
      const { store, id, manifest, pathsAtDispatch } = await startBackgroundScan();
      expect(store.files(id).map((file) => file.path)).toEqual(["source.ts"]);
      expect(JSON.stringify(store.getScan(id)?.request)).not.toContain("sentinel-");
      expect(store.lockState(id)).toBeUndefined();
      expect(manifest.entries.get(id)).toEqual([{ path: "source.ts", mode: 0o10_0644 }]);
      expect(pathsAtDispatch).toEqual([[{ path: "source.ts", mode: 0o10_0644 }]]);
      const recordedHashes = manifest.recordTrackedHashes.mock.calls[0]?.[1];
      expect(recordedHashes).toHaveLength(1);
      expect(recordedHashes?.[0]?.path).toBe("source.ts");
      expect(typeof recordedHashes?.[0]?.sha256).toBe("string");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("background scan report export", () => {
  it(
    "exports the report for a background scan",
    async () => {
      const { manager, id, root } = await startBackgroundScan();
      const exported = await manager.exportReport(id);
      expect(exported.outDir.startsWith(`${await realpath(root)}/code-scanner-report-`)).toBe(true);
      expect(exported.files).toContain("findings.json");
      expect(exported.files).toContain("summary.json");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("scan selection and tracked manifest", () => {
  it("passes a FIO-only selection to the detector builder", async () => {
    const { selected } = await startFioSelectionScan();
    expect(selected).toEqual([["fio"]]);
  });

  it("persists an empty tracked-file manifest distinctly from a missing one", async () => {
    const { id, manifest } = await startEmptyManifestScan();
    expect(manifest.entries.get(id)).toEqual([]);
    expect(manifest.readTrackedManifest(id)).toEqual([]);
  });
});

describe("historical Jev-judged scans", () => {
  it("rejects resuming a historical Jev-judged scan", async () => {
    const { historyPath, repo, store } = await createRepo();
    openLegacyJudgedScan(store, repo, "legacy-resume");
    const manager = createUiRunManager(baseManagerOptions(store, historyPath));
    await expect(
      manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: "legacy-resume" }),
    ).rejects.toMatchObject({ code: "judge-deferred" });
  });

  it("rejects adding a stream to a historical Jev-judged scan", async () => {
    const { historyPath, repo, store } = await createRepo();
    openLegacyJudgedScan(store, repo, "legacy-add-stream");
    const manager = createUiRunManager(baseManagerOptions(store, historyPath));
    await expect(
      manager.addStream("legacy-add-stream", { detectorId: "pi" }),
    ).rejects.toMatchObject({ code: "judge-deferred" });
  });
});

describe("dashboard drift probe", () => {
  it("compares live tracked paths against the original scan manifest", async () => {
    const { store, scan } = await prepareDriftedScan();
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
});

describe("parent-symlink drift protection", () => {
  it("does not pass an outside file through a confirmed parent-symlink drift", async () => {
    const { manager, store, repo, outside, receivedText, id } = await startParentSymlinkScan();
    receivedText.clear();
    await rm(join(repo, "nested"), { recursive: true, force: true });
    await symlink(outside, join(repo, "nested"), "dir");
    await manager.addStream(id, { detectorId: "pi", acknowledgeDrift: true });
    await vi.waitFor(
      () => {
        expect(store.scanRuns(id)[1]?.status).toBe("completed");
      },
      { timeout: 5000 },
    );
    expect(receivedText).not.toContain(EXTERNAL_CONTENT);
  });
});

describe("concurrent add-stream confirmations", () => {
  it("admits exactly one of two concurrent add-stream confirmations for the same stream", async () => {
    const { historyPath, repo, store } = await createRepo();
    const options = { ...baseManagerOptions(store, historyPath), ...manifestHarness() };
    const manager = createUiRunManager(options);
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await vi.waitFor(
      () => {
        expect(store.getScan(id)?.status).toBe("completed");
      },
      { timeout: 5000 },
    );
    const outcomes = await Promise.allSettled([
      manager.addStream(id, { detectorId: "pi" }),
      manager.addStream(id, { detectorId: "pi" }),
    ]);
    await vi.waitFor(
      () => {
        expect(store.scanRuns(id)[1]?.status).toBe("completed");
      },
      { timeout: 5000 },
    );
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: "scan-already-running" });
    expect(store.scanRuns(id)).toHaveLength(2);
  });
});
