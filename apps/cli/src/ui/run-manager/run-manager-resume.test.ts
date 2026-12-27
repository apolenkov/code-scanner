import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Detector } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { afterEach, expect, it, vi } from "vitest";

import { setField } from "../../test-utils/scan/mutable-fixture.js";
import {
  builder,
  cleanupRuns,
  createRepo,
  env,
  preflightDeps,
} from "../../test-utils/ui/ui-run-manager.fixture.js";
import { createUiRunManager } from "../../test-utils/ui-run-manager-runtime.fixture.js";
import { readPortablePayload } from "../export/export-payload.js";
import {
  ageStoredPiFingerprint,
  holdLiveRunLease,
  holdStaleRunLease,
  stageAddedFile,
  writeDriftedWorktree,
} from "./run-manager-resume-test/resume-repo-operations.fixture.js";
import {
  expectStoredScanUnchanged,
  startBlockedSnapshotScan,
  startCompletedDriftScan,
  startInterruptedScan,
  startPreDefaultPiScan,
  startStoppedTrackedScan,
  waitForAddedRunCompleted,
} from "./run-manager-resume-test/resume-scenarios.fixture.js";

afterEach(cleanupRuns);

it("requires drift confirmation before adding a stream", async () => {
  const { repo, store, manager, id } = await startCompletedDriftScan();
  await writeDriftedWorktree(repo);
  await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toMatchObject({
    code: "head-drift",
  });
  expect(store.scanRuns(id)).toHaveLength(1);
});

it("restricts add-stream to saved paths after drift confirmation", async () => {
  const { repo, store, scanned, manager, id } = await startCompletedDriftScan();
  await writeDriftedWorktree(repo);
  await manager.addStream(id, {
    detectorId: "pi",
    acknowledgeDrift: true,
  });
  await vi.waitFor(
    () => {
      expect(store.scanRuns(id)).toHaveLength(2);
    },
    { timeout: 5000 },
  );
  await vi.waitFor(
    () => {
      expect(store.scanRuns(id)[1]?.status).toBe("completed");
    },
    { timeout: 5000 },
  );
  expect(store.getScan(id)?.status).toBe("completed");
  expect(scanned.paths).toContain("source.ts");
  expect(scanned.paths).not.toContain("added.ts");
});

it("allows add-stream after a stopped scan and keeps the original path set", async () => {
  const { repo, store, manager, id, tracking } = await startStoppedTrackedScan();
  await stageAddedFile(repo);
  await manager.addStream(id, {
    detectorId: "oss",
    ossTools: ["gitleaks"],
    acknowledgeDrift: true,
  });
  await vi.waitFor(
    () => {
      expect(store.scanRuns(id)[1]?.status).toBe("completed");
    },
    { timeout: 5000 },
  );
  expect(store.getScan(id)?.status).toBe("stopped-manual");
  expect(tracking.ossPaths).toEqual(["source.ts"]);
  expect(tracking.detectorPathSets).toEqual([["source.ts"], ["source.ts"], ["source.ts"]]);
  expect(tracking.selectedOssTools).toEqual([["gitleaks"]]);
});

it("requires drift confirmation when resuming a stopped scan", async () => {
  const { repo, store, manager, id, tracking } = await startStoppedTrackedScan();
  await stageAddedFile(repo);
  await manager.addStream(id, {
    detectorId: "oss",
    ossTools: ["gitleaks"],
    acknowledgeDrift: true,
  });
  await waitForAddedRunCompleted(store, id);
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
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );
  expect(tracking.agwPaths).toEqual(["source.ts", "source.ts"]);
});

it("stops an interrupted scan after the committed group and reports both paths", async () => {
  const { store, id, agwPaths } = await startInterruptedScan();
  expect(store.completedKeys(id).size).toBe(1);
  expect([...agwPaths].sort()).toEqual(["source.ts", "zz-last.ts"]);
});

it("resumes an interrupted run and reruns only unfinished groups", async () => {
  const { historyPath, repo, store, manager, id, agwPaths } = await startInterruptedScan();
  holdStaleRunLease(historyPath, id);
  expect(store.getScan(id)?.status).toBe("running");

  // An interrupted resume has no final timings, so export must refuse it.
  expect(() => readPortablePayload(historyPath, id)).toThrow(
    expect.objectContaining({ code: "export-metadata-invalid" }),
  );
  agwPaths.clear();
  await manager.start({
    targetDir: repo,
    streams: ["agw"],
    resumeFrom: id,
  });
  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );

  expect(readPortablePayload(historyPath, id).summary.exitReason).toBe("completed");
  expect(agwPaths).toEqual(["zz-last.ts"]);
  const runs = store.scanRuns(id);
  expect(runs.map((run) => run.status)).toEqual(["stopped-manual", "failed", "completed"]);
  expect(runs[1]?.detail).toEqual({ interrupted: "owner-lease-stale" });
  expect(store.files(id)).toHaveLength(2);
  expect(store.lockState(id)).toBeUndefined();
});

it("recomputes a resumed Pi-snapshot scan whose fingerprint changed, in the same scan", async () => {
  const { historyPath, repo, store, manager, id } = await startBlockedSnapshotScan();
  ageStoredPiFingerprint(historyPath, id);
  expect(store.getScan(id)?.configHash).toBe("old-hash");

  await manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id });
  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );

  const newHash = store.getScan(id)?.configHash ?? "";
  expect(newHash).not.toBe("old-hash");
  expect(store.completedKeysForStream(id, "agw", { inputFp: newHash }).size).toBe(2);
  const runs = store.scanRuns(id);
  expect(runs).toHaveLength(2);
  expect(runs.at(-1)?.inputFp).toBe(newHash);
});

it("refuses resume of a pre-default scan whose only drift is the pi +batch suffix", async () => {
  const scenario = await startPreDefaultPiScan();
  setField(scenario.piSuffix, "value", "+batch");
  await expect(
    scenario.manager.start({
      targetDir: scenario.repo,
      streams: ["pi", "agw"],
      resumeFrom: scenario.id,
    }),
  ).rejects.toMatchObject({ code: "resume-mismatch" });
  await expect(
    scenario.manager.start({
      targetDir: scenario.repo,
      streams: ["pi", "agw"],
      resumeFrom: scenario.id,
    }),
  ).rejects.toThrow(/--no-pi-batch/);
  expectStoredScanUnchanged(scenario);
});

it("refuses add-stream of a pre-default scan whose only drift is the pi +batch suffix", async () => {
  const scenario = await startPreDefaultPiScan();
  setField(scenario.piSuffix, "value", "+batch");
  await expect(scenario.manager.addStream(scenario.id, { detectorId: "oss" })).rejects.toThrow(
    /--no-pi-batch/,
  );
  await expect(
    scenario.manager.addStream(scenario.id, { detectorId: "oss" }),
  ).rejects.toMatchObject({ code: "resume-mismatch" });
  expectStoredScanUnchanged(scenario);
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
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );

  holdLiveRunLease(historyPath, id);

  await expect(
    manager.start({ targetDir: repo, streams: ["agw"], resumeFrom: id }),
  ).rejects.toMatchObject({ code: "scan-already-running" });
  expect(store.getScan(id)?.status).toBe("running");
  expect(store.scanRuns(id)).toHaveLength(2);
});

it("leaves history and export resumable after refusing drift", async () => {
  const { historyPath, repo, store, manager, id } = await startInterruptedScan();
  const request = { targetDir: repo, streams: ["agw"], resumeFrom: id };
  await stageAddedFile(repo);
  const before = store.scanRuns(id);
  await expect(manager.start(request)).rejects.toMatchObject({ code: "head-drift" });
  expect(store.scanRuns(id)).toEqual(before);
  expect(readPortablePayload(historyPath, id).summary.exitReason).toBe("aborted");
  await manager.start({ ...request, acknowledgeDrift: true });
  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );
  expect(readPortablePayload(historyPath, id).summary.exitReason).toBe("completed");
});

const binaryFindingScan =
  (repo: string): Detector["scan"] =>
  async ({ item, skippedReason }) => {
    expect(skippedReason).toBe("binary");
    const bytes = await readFile(join(repo, item.path));
    return {
      status: "ok",
      findings: bytes.includes(0x41)
        ? [
            {
              kind: "credential-secret",
              excerpt: "synthetic marker",
              confidence: "high",
              detectorVersion: "oss@test-v1",
              engine: "gitleaks",
            },
          ]
        : [],
    };
  };

const waitForCompleted = async (store: HistoryStore, id: string, runs: number): Promise<void> => {
  await vi.waitFor(
    () => {
      expect(store.scanRuns(id)).toHaveLength(runs);
      expect(store.scanRuns(id).at(-1)?.status).toBe("completed");
      expect(store.getScan(id)?.status).toBe("completed");
      expect(store.lockState(id)).toBeUndefined();
    },
    { timeout: 5000 },
  );
};

const assertBinaryFindings = (store: HistoryStore, id: string, paths: readonly string[]): void => {
  expect.soft(store.getScan(id)?.summary).toMatchObject({
    counts: { findings: paths.length, flagged: paths.length },
  });
  expect
    .soft(
      store
        .consolidatedFindings(id)
        .flatMap((finding) => finding.paths)
        .sort(),
    )
    .toEqual(paths);
  expect
    .soft(
      store
        .files(id)
        .filter((row) => row.verdict === "flagged")
        .map((row) => row.path)
        .sort(),
    )
    .toEqual(paths);
};

const CHANGED_BINARY = "a.bin";

const startBinaryRun = async (paths: readonly string[]) => {
  const { historyPath, repo, store } = await createRepo(paths);
  await Promise.all(paths.map((path) => writeFile(join(repo, path), Buffer.from([0, 0x41]))));
  const manager = createUiRunManager({
    store,
    historyPath,
    env: env(),
    preflightDeps,
    buildDetectors: () => ({
      detectors: [
        { id: "oss", version: "oss@test-v1", scansSkipped: true, scan: binaryFindingScan(repo) },
      ],
      close: () => Promise.resolve(),
    }),
  });
  const { id } = await manager.start({
    targetDir: repo,
    streams: ["oss"],
    ossTools: ["gitleaks"],
  });
  await waitForCompleted(store, id, 1);
  return { repo, store, manager, id };
};

it.each([{ paths: [CHANGED_BINARY] }, { paths: [CHANGED_BINARY, "b.bin"] }])(
  "reconciles a changed binary on resume with the independent run summary ($paths)",
  async ({ paths }) => {
    const { repo, store, manager, id } = await startBinaryRun(paths);
    assertBinaryFindings(store, id, paths);
    await writeFile(join(repo, CHANGED_BINARY), Buffer.from([0, 0x42]));
    await manager.start({
      targetDir: repo,
      streams: ["oss"],
      resumeFrom: id,
      acknowledgeDrift: true,
    });
    await waitForCompleted(store, id, 2);
    const remaining = paths.filter((path) => path !== CHANGED_BINARY);
    assertBinaryFindings(store, id, remaining);
    expect(
      store
        .findings(id)
        .flatMap((finding) => finding.paths)
        .sort(),
    ).toEqual(paths);
    const exported = await manager.exportReport(id);
    const report: unknown = JSON.parse(
      await readFile(join(exported.outDir, "findings.json"), "utf8"),
    );
    expect.soft(report).toMatchObject({ findings: remaining.map((path) => ({ paths: [path] })) });
  },
);
