import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import {
  cleanupRuns,
  createRepo,
  deferred,
  REAL_SCAN_TIMEOUT_MS,
} from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import {
  createBinarySkipManager,
  createExportManager,
  createInterruptedBatchPiManager,
  createPathDriftManager,
  createPiCaptureManager,
} from "./run-manager-add-stream-test/add-stream-managers.fixture.js";
import {
  createPathDriftRepo,
  createReadPhaseExclusionRepo,
  expectReadPhaseExcludedRows,
  hasJoinedShaFinding,
  pathSetSignatures,
  resumeOssScan,
} from "./run-manager-add-stream-test/add-stream-scenarios.fixture.js";

vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).viewerTemplateMock(),
);
vi.mock("../streams/streams.js", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).streamsMock(
    importOriginal,
  ),
);

afterEach(cleanupRuns);

it(
  "runs Pi on the saved files when it is added to an OSS-only scan",
  async () => {
    const { historyPath, repo, store } = await createRepo();
    const calls = createMutableArray<string>();
    const manager = createPiCaptureManager(store, historyPath, calls);
    const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
    await vi.waitFor(() => {
      expect(store.lockState(id)).toBeUndefined();
    });
    await manager.addStream(id, { detectorId: "pi" });
    await vi.waitFor(() => {
      expect(store.lockState(id)).toBeUndefined();
    });
    expect(calls).toEqual(["source.ts"]);
    expect(store.files(id)[0]?.piStatus).toBe("checked");
    await manager.shutdown();
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "recomputes path-dependent OSS when a resumed file joins another SHA group",
  async () => {
    const { firstContent, historyPath, repo, store } = await createPathDriftRepo();
    const scannedPathSets = createMutableArray<string[]>();
    const manager = createPathDriftManager(store, historyPath, scannedPathSets);

    const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
    await vi.waitFor(() => {
      expect(store.lockState(id)).toBeUndefined();
    });
    expect(pathSetSignatures(scannedPathSets)).toEqual(["a.ts", "b.ts"]);
    expect(store.findings(id)).toEqual([]);

    await writeFile(join(repo, "b.ts"), firstContent);
    await resumeOssScan(manager, repo, id);
    await vi.waitFor(() => {
      expect(store.lockState(id)).toBeUndefined();
    });
    expect(pathSetSignatures(scannedPathSets)).toEqual(["a.ts", "a.ts,b.ts", "b.ts"]);
    expect(hasJoinedShaFinding(store, id)).toBe(true);
    expect(store.files(id).every((file) => file.verdict === "flagged")).toBe(true);

    await resumeOssScan(manager, repo, id);
    await vi.waitFor(() => {
      expect(store.lockState(id)).toBeUndefined();
    });
    expect(store.scanRuns(id).map((run) => run.status)).toEqual([
      "completed",
      "completed",
      "completed",
    ]);
    expect(pathSetSignatures(scannedPathSets)).toEqual(["a.ts", "a.ts,b.ts", "b.ts"]);
    await manager.shutdown();
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "records binary Pi skips when an added Pi run stops on a text file",
  async () => {
    const { historyPath, repo, store } = await createRepo(["a.ts", "z.bin"]);
    await writeFile(join(repo, "z.bin"), Buffer.from([0, 1, 2]));
    const started = deferred();
    const manager = createBinarySkipManager(store, historyPath, started);
    const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
    await vi.waitFor(() => {
      expect(store.lockState(id)).toBeUndefined();
    });
    await manager.addStream(id, {
      detectorId: "pi",
      acknowledgeDrift: true,
    });
    await started.promise;
    await manager.stop(id);
    await vi.waitFor(
      () => {
        expect(store.lockState(id)).toBeUndefined();
      },
      { timeout: 5000 },
    );
    const binary = store.files(id).find((file) => file.path === "z.bin");
    expect(binary).toMatchObject({
      piStatus: "technical-skip",
      piReason: "file-excluded",
    });
    expect(binary?.streams.get("pi")).toBe("skipped");
    expect(store.scanRuns(id).find((run) => run.streamKey === "pi")?.status).toBe("stopped-manual");
    await manager.shutdown();
  },
  REAL_SCAN_TIMEOUT_MS,
);

it("refuses a repeated pi add-stream whose interrupted run predates the +batch default", async () => {
  const { historyPath, repo, store } = await createRepo();
  const piSuffix = { value: "" };
  const started = deferred();
  const manager = createInterruptedBatchPiManager(store, historyPath, { started, piSuffix });
  const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("completed");
    },
    { timeout: 5000 },
  );

  // The pre-default binary's pi add-stream was interrupted mid-run.
  await manager.addStream(id, { detectorId: "pi" });
  await started.promise;
  await manager.stop(id);
  await vi.waitFor(
    () => {
      expect(store.lockState(id)).toBeUndefined();
    },
    { timeout: 5000 },
  );
  const interrupted = store.scanRuns(id).find((run) => run.streamKey === "pi");
  expect(interrupted?.detectorFp).toBe("pi@test-v1");
  expect(interrupted?.status).not.toBe("completed");

  // Under the +batch default the retried stream refuses with the same
  // opt-out hint a resume refusal carries — not a bare fingerprint
  // mismatch.
  setField(piSuffix, "value", "+batch");
  await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toThrow(/--no-pi-batch/);
  await expect(manager.addStream(id, { detectorId: "pi" })).rejects.toThrow(/new scan/);
  expect(store.scanRuns(id)).toHaveLength(2);
});

it(
  "exports a Pi run with read-phase exclusions before and after a stream add",
  async () => {
    const { root, historyPath, repo, store } = await createReadPhaseExclusionRepo();
    const manager = createExportManager(store, historyPath);
    const excluded = {
      piStatus: "technical-skip",
      piReason: "file-excluded",
    };
    const { id } = await manager.start({ targetDir: repo, streams: ["pi"] });
    await vi.waitFor(
      () => {
        expect(store.getScan(id)?.status).toBe("completed");
      },
      { timeout: REAL_SCAN_TIMEOUT_MS },
    );
    expectReadPhaseExcludedRows(store, id, excluded);
    const exportedBefore = await manager.exportReport(id, join(root, "export-before"));
    expect(exportedBefore.files).toContain("summary.json");

    // A stream added without Pi re-reads the target; the stored Pi
    // state of the excluded rows survives (spec dashboard-history-coverage).
    await manager.addStream(id, { detectorId: "agw" });
    await vi.waitFor(
      () => {
        expect(store.scanRuns(id)[1]?.status).toBe("completed");
      },
      { timeout: REAL_SCAN_TIMEOUT_MS },
    );
    expectReadPhaseExcludedRows(store, id, excluded);
    const exportedAfter = await manager.exportReport(id, join(root, "export-after"));
    expect(exportedAfter.files).toContain("summary.json");
  },
  REAL_SCAN_TIMEOUT_MS,
);
