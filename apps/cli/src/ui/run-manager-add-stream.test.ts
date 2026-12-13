import { execFileSync } from "node:child_process";
import { symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  builder,
  cleanupRuns,
  createRepo,
  deferred,
  env,
  GIT_COMMAND,
  manifestHarness,
  preflightDeps,
  REAL_SCAN_TIMEOUT_MS,
} from "../test-utils/ui-run-manager.fixture.js";
import { createUiRunManager } from "./run-manager.js";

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

describe("createUiRunManager foreign active-job progress", () => {
  afterEach(cleanupRuns);

  it(
    "runs Pi on the saved files when it is added to an OSS-only scan",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const calls: string[] = [];
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        warn: () => undefined,
        preflightDeps,
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            scan: ({ item }) => {
              if (id === "pi") calls.push(item.path);
              return Promise.resolve({ status: "ok", findings: [] });
            },
          })),
          close: () => Promise.resolve(),
        }),
      });
      const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      await manager.addStream(id, { detectorId: "pi" });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      expect(calls).toEqual(["source.ts"]);
      expect(store.files(id)[0]?.piStatus).toBe("checked");
      await manager.shutdown();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "recomputes path-dependent OSS when a resumed file joins another SHA group",
    async () => {
      const { root, historyPath, repo, store } = await createRepo([
        "a.ts",
        "b.ts",
      ]);
      const firstContent = "const shared = true;\n";
      await writeFile(join(repo, "a.ts"), firstContent);
      await writeFile(join(repo, "b.ts"), "const separate = true;\n");
      execFileSync(GIT_COMMAND, ["add", "a.ts", "b.ts"], { cwd: repo });
      execFileSync(GIT_COMMAND, ["commit", "--quiet", "-m", "distinct files"], {
        cwd: repo,
      });
      await writeFile(
        join(repo, "code-scanner.config.json"),
        JSON.stringify({ cache: { enabled: false, dir: join(root, "cache") } }),
      );

      const scannedPathSets: string[][] = [];
      const pathSetSignatures = () =>
        scannedPathSets.map((paths) => paths.toSorted().join(",")).sort();
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        warn: () => undefined,
        preflightDeps,
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
            dependsOnPaths: true,
            scan: ({ paths }) => {
              const groupPaths = [...(paths ?? [])];
              scannedPathSets.push(groupPaths);
              return Promise.resolve({
                status: "ok" as const,
                findings:
                  groupPaths.includes("a.ts") && groupPaths.includes("b.ts")
                    ? [
                        {
                          kind: "internal-domain" as const,
                          span: { startLine: 1, endLine: 1 },
                          excerpt: "synthetic-marker.invalid",
                          confidence: "high" as const,
                          detectorVersion: "oss@test-v1",
                        },
                      ]
                    : [],
              });
            },
          })),
          close: () => Promise.resolve(),
        }),
      });

      const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      expect(pathSetSignatures()).toEqual(["a.ts", "b.ts"]);
      expect(store.findings(id)).toEqual([]);

      await writeFile(join(repo, "b.ts"), firstContent);
      await manager.start({
        targetDir: repo,
        streams: ["oss"],
        resumeFrom: id,
        acknowledgeDrift: true,
      });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());

      expect(pathSetSignatures()).toEqual(["a.ts", "a.ts,b.ts", "b.ts"]);
      expect(
        store
          .consolidatedFindings(id)
          .some(
            (finding) =>
              finding.kind === "internal-domain" &&
              finding.paths.includes("a.ts") &&
              finding.paths.includes("b.ts"),
          ),
      ).toBe(true);
      expect(store.files(id).every((file) => file.verdict === "flagged")).toBe(
        true,
      );

      await manager.start({
        targetDir: repo,
        streams: ["oss"],
        resumeFrom: id,
        acknowledgeDrift: true,
      });
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());

      expect(store.scanRuns(id).map((run) => run.status)).toEqual([
        "completed",
        "completed",
        "completed",
      ]);
      expect(pathSetSignatures()).toEqual(["a.ts", "a.ts,b.ts", "b.ts"]);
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
      const manager = createUiRunManager({
        store,
        historyPath,
        env: env(),
        warn: () => undefined,
        preflightDeps,
        buildDetectors: (input) => ({
          detectors: input.streams.map((id) => ({
            id,
            version: `${id}@test-v1`,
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
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined());
      await manager.addStream(id, {
        detectorId: "pi",
        acknowledgeDrift: true,
      });
      await started.promise;
      await manager.stop(id);
      await vi.waitFor(() => expect(store.lockState(id)).toBeUndefined(), {
        timeout: 5000,
      });

      const binary = store.files(id).find((file) => file.path === "z.bin");
      expect(binary).toMatchObject({
        piStatus: "technical-skip",
        piReason: "file-excluded",
      });
      expect(binary?.streams.get("pi")).toBe("skipped");
      expect(
        store.scanRuns(id).find((run) => run.streamKey === "pi")?.status,
      ).toBe("stopped-manual");
      await manager.shutdown();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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
      // state of the excluded rows survives (spec dashboard-history-coverage).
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
