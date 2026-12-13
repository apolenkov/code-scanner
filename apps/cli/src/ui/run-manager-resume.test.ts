import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openHistory } from "@codescan/history";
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
  resources,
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

  it("recomputes a resumed Pi-snapshot scan whose fingerprint changed, in the same scan", async () => {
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
    // Age the stored fingerprint: a Pi snapshot recorded under another hash.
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
});
