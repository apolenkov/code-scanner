import { afterEach, expect, it, vi } from "vitest";

import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import {
  cleanupRuns,
  REAL_SCAN_TIMEOUT_MS,
} from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import { subscribeToProgress } from "./run-manager-shutdown-test/shutdown-run-steps.fixture.js";
import {
  startAbortingScanScenario,
  startFinishSkippedScenario,
  startNeverDrainingScenario,
  startPreflightFailureScenario,
  startTailRetryScenario,
} from "./run-manager-shutdown-test/shutdown-scenarios.fixture.js";

vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).viewerTemplateMock(),
);

vi.mock("../streams/streams.js", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).streamsMock(
    importOriginal,
  ),
);

afterEach(cleanupRuns);

it("stops an active detector and waits for its group to drain", async () => {
  const { manager, store, id } = await startAbortingScanScenario();
  await manager.stop(id);

  await vi.waitFor(
    () => {
      expect(store.getScan(id)?.status).toBe("stopped-manual");
    },
    { timeout: 5000 },
  );
  expect(store.lockState(id)).toBeUndefined();
  expect(store.files(id)).toHaveLength(1);
});

it(
  "emits done when registered resume preparation fails",
  async () => {
    const scenario = await startPreflightFailureScenario();
    const resume = scenario.manager.start({
      targetDir: scenario.repo,
      streams: ["agw"],
      resumeFrom: scenario.id,
    });
    const rejected = expect(resume).rejects.toMatchObject({
      code: "preflight-failed",
    });
    await scenario.probing.promise;
    const { events, unsubscribe } = subscribeToProgress(scenario.manager, scenario.id);
    scenario.release.resolve();
    await rejected;
    unsubscribe();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "done",
      data: { status: "failed" },
    });
    expect(scenario.store.lockState(scenario.id)).toBeUndefined();
    await scenario.manager.shutdown();
    await scenario.initial.shutdown();
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "shutdown prevents the next finish-skipped job after successful cleanup",
  async () => {
    const scenario = await startFinishSkippedScenario();
    scenario.store.setStreamSkipped(scenario.id, ["oss", "agw"]);
    setField(scenario.state, "retry", true);
    await scenario.manager.finishSkipped(scenario.id);
    await scenario.cleaning.promise;
    const shutdown = scenario.manager.shutdown();
    scenario.release.resolve();
    await shutdown;
    expect(scenario.retried).toEqual(["agw"]);
    expect(
      scenario.store
        .scanRuns(scenario.id)
        .filter((run) => run.kind === "stream")
        .map((run) => run.streamKey),
    ).toEqual(["agw"]);
    expect(scenario.store.getScan(scenario.id)?.streamState?.skipped).toEqual(["oss"]);
    expect(scenario.store.lockState(scenario.id)).toBeUndefined();
  },
  REAL_SCAN_TIMEOUT_MS,
);

it("shutdown aborts a running scan and waits until its lease is released", async () => {
  const { manager, store, id } = await startAbortingScanScenario();
  await manager.shutdown();

  expect(store.getScan(id)?.status).toBe("stopped-manual");
  expect(store.lockState(id)).toBeUndefined();
});

it(
  "shutdown rejects after the bounded wait when a job never drains",
  async () => {
    const { manager } = await startNeverDrainingScenario();
    await expect(manager.shutdown()).rejects.toThrow(/still running/);
  },
  REAL_SCAN_TIMEOUT_MS,
);

it.each([false, true])(
  "repeated tail retry restores completed stream results (added=%s)",
  async (added) => {
    const scenario = await startTailRetryScenario(added);
    if (added) {
      await scenario.manager.addStream(scenario.id, { detectorId: "agw" });
      await vi.waitFor(() => {
        expect(scenario.store.lockState(scenario.id)).toBeUndefined();
      });
    }
    setField(scenario.state, "round", 1);
    scenario.calls.clear();
    await scenario.manager.retryStream(scenario.id, { detectorId: "agw" });
    await vi.waitFor(() => {
      expect(scenario.store.lockState(scenario.id)).toBeUndefined();
    });
    expect(scenario.calls.toSorted()).toEqual(["b.ts", "source.ts"]);
    setField(scenario.state, "round", 2);
    scenario.calls.clear();
    await scenario.manager.retryStream(scenario.id, { detectorId: "agw" });
    await vi.waitFor(() => {
      expect(scenario.store.lockState(scenario.id)).toBeUndefined();
    });
    expect(scenario.calls).toEqual(["b.ts"]);
    expect(
      scenario.store.files(scenario.id).every((file) => file.streams.get("agw") === "checked"),
    ).toBe(true);
    await scenario.manager.shutdown();
  },
  REAL_SCAN_TIMEOUT_MS,
);
