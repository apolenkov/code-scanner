import { rmSync } from "node:fs";

import type { DetectorId } from "@codescan/core";
import type * as codescanDetectors from "@codescan/detectors";
import { afterEach, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import {
  handles,
  harness,
  holdControl,
  holdEveryFileWithFailure,
  managers,
  post,
  roots,
  SCAN_TIMEOUT_MS,
  stores,
  TOKEN,
  waitFor,
  waitForTerminal,
} from "./gate-control-test/harness.fixture.js";
import {
  expectAgwSkippedOutcome,
  expectBusyRetryAndForeignOriginRejected,
  expectFinishedSkippedOutcome,
  expectInvalidGateRequestsRejected,
  expectLiveGateProgress,
  expectPartiallyCheckedSkip,
  expectResumeKeepsSkipped,
  expectRetryReRunsTails,
  skipBothHeldStreams,
} from "./gate-control-test/scenarios.fixture.js";

vi.mock("@codescan/detectors", async (importOriginal) => ({
  ...(await importOriginal<typeof codescanDetectors>()),
  defaultWorkerCount: () => 4,
}));

afterEach(async () => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  await forEachSequential(managers.splice(0), async (manager) => {
    await manager.shutdown().catch(() => undefined);
  });
  stores.splice(0).forEach((store) => {
    store.close();
  });
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true, force: true });
  });
});

it(
  "skips one stream live while the other completes",
  async () => {
    const slow = holdControl();
    holdEveryFileWithFailure(slow);
    const fast = holdControl();
    const { repo, store, port } = await harness({ agw: slow, oss: fast });
    const started = await post(port, "/api/scans", {
      targetDir: repo,
      streams: ["agw", "oss"],
    });
    expect(started.status).toBe(201);
    const { id } = (await started.json()) as { id: string };
    await waitFor("both agw calls held", () => slow.calls.length >= 2);
    const skipped = await post(port, `/api/scans/${id}/streams/agw/skip`, {});
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toEqual({ skipped: "agw" });
    await expectAgwSkippedOutcome({ slow, store, id, port });
  },
  SCAN_TIMEOUT_MS,
);

it(
  "skips a partially checked stream without 409",
  async () => {
    const slow = holdControl();
    slow.holdPaths.add("b.ts");
    const fast = holdControl();
    const { repo, store, port } = await harness({ agw: slow, oss: fast });
    await expectPartiallyCheckedSkip({ port, repo, slow, store });
  },
  SCAN_TIMEOUT_MS,
);

it(
  "ordinary resume keeps skipping the flagged stream",
  async () => {
    const slow = holdControl();
    holdEveryFileWithFailure(slow);
    const fast = holdControl();
    const { repo, store, manager } = await harness({ agw: slow, oss: fast });
    const { id } = await manager.start({
      targetDir: repo,
      streams: ["agw", "oss"] as DetectorId[],
    });
    await expectResumeKeepsSkipped({ slow, manager, id, store, repo });
  },
  SCAN_TIMEOUT_MS,
);

it(
  "retry re-runs only the tails",
  async () => {
    const flaky = holdControl();
    flaky.failPaths.add("b.ts");
    const steady = holdControl();
    const { repo, store, port } = await harness(
      { agw: flaky, oss: steady },
      { CODE_SCANNER_RETRY_ATTEMPTS: "0" },
    );
    const started = await post(port, "/api/scans", {
      targetDir: repo,
      streams: ["agw", "oss"],
    });
    expect(started.status).toBe(201);
    const { id } = (await started.json()) as { id: string };
    await waitForTerminal(store, id);
    expect(store.getScan(id)?.status).toBe("completed");
    await expectRetryReRunsTails({ store, id, port });
  },
  SCAN_TIMEOUT_MS,
);

it(
  "finish-skipped chains every skipped stream",
  async () => {
    const slowA = holdControl();
    holdEveryFileWithFailure(slowA);
    const slowB = holdControl();
    holdEveryFileWithFailure(slowB);
    const { repo, store, port } = await harness({
      agw: slowA,
      oss: slowB,
    });
    const started = await post(port, "/api/scans", {
      targetDir: repo,
      streams: ["agw", "oss"],
    });
    const { id } = (await started.json()) as { id: string };
    await skipBothHeldStreams({ port, id, slowA, slowB });
    await expectFinishedSkippedOutcome({ store, id, port });
  },
  SCAN_TIMEOUT_MS,
);

it(
  "rejects bad gate requests and foreign origins",
  async () => {
    const fast = holdControl();
    const { repo, store, port } = await harness({ oss: fast });
    const missing = await post(port, "/api/scans/nope/streams/oss/skip", {});
    expect(missing.status).toBe(404);
    const started = await post(port, "/api/scans", {
      targetDir: repo,
      streams: ["oss"],
    });
    await expectInvalidGateRequestsRejected({ started, store, port });
    await expectBusyRetryAndForeignOriginRejected({ port, repo, store });
  },
  SCAN_TIMEOUT_MS,
);

it(
  "exposes gates on the live progress event",
  async () => {
    const slow = holdControl();
    slow.holdPaths.add("b.ts");
    const fast = holdControl();
    const { repo, store, port } = await harness({ agw: slow, oss: fast });
    const started = await post(port, "/api/scans", {
      targetDir: repo,
      streams: ["agw", "oss"],
    });
    const { id } = (await started.json()) as { id: string };
    await waitFor("agw held", () => slow.calls.includes("b.ts"));
    await waitFor("files landed", () => store.consolidatedFiles(id).length > 0);
    const progress = await fetch(`http://127.0.0.1:${String(port)}/api/scans/${id}/progress`, {
      headers: { "x-codescan-token": TOKEN },
    });
    await expectLiveGateProgress({ progress, slow, store, id });
  },
  SCAN_TIMEOUT_MS,
);
