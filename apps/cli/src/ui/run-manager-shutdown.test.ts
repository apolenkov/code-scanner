import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Detector } from "@codescan/core";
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
import type { UiProgressEvent } from "./dto.js";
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
});
