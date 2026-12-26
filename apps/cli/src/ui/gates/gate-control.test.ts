import { rmSync } from "node:fs";

import type { DetectorId } from "@codescan/core";
import type * as codescanDetectors from "@codescan/detectors";
import type { HistoryFileRow } from "@codescan/history";
import { afterEach, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/scan/async-fixture.js";
import { setField } from "../../test-utils/scan/mutable-fixture.js";
import type { ApiScanDetail } from "../contract/dto.js";
import { readPortablePayload } from "../export/export-payload.js";
import {
  get,
  handles,
  type Harness,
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
  expectResumeKeepsGitleaks,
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

const bothChecked = ({ streams }: HistoryFileRow): boolean =>
  streams.get("agw") === "checked" && streams.get("oss") === "checked";

it(
  "finishes a stopped retry after the other tool, preserving checked files",
  async () => {
    const controls = { agw: holdControl(), oss: holdControl() };
    holdEveryFileWithFailure(controls.agw);
    holdEveryFileWithFailure(controls.oss);
    const { dbPath, repo, port, store, manager } = await harness(controls);
    const { id } = await manager.start({ targetDir: repo, streams: ["agw", "oss"] });
    await skipBothHeldStreams({ port, id, slowA: controls.agw, slowB: controls.oss });
    await waitForTerminal(store, id);
    const retry = holdControl();
    retry.holdPaths.add("b.ts");
    setField(controls, "agw", retry);
    await manager.finishSkipped(id);
    await waitFor("first file checked", () =>
      store.files(id).some((file) => file.streams.get("agw") === "checked"),
    );
    const live = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
    expect(live.gates?.agw).toMatchObject({ activeRetry: true, pendingFiles: 1 });
    await manager.stop(id);
    await waitFor("stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
    const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
    expect(detail.gates?.agw).toMatchObject({ state: "awaiting-finish", pendingFiles: 1 });
    expect(detail.coverage.agw).toMatchObject({ checked: 1, skipped: 0 });
    expect(readPortablePayload(dbPath, id).summary.exitReason).toBe("aborted");
    await expectAbandonedRetry({ store, port, id, dbPath });
    retry.release();
    await manager.finishSkipped(id);
    await waitFor("both finished", () => store.files(id).every(bothChecked));
    expect(retry.calls.filter((path) => path === "a.ts")).toHaveLength(1);
  },
  SCAN_TIMEOUT_MS,
);

it(
  "keeps an ordinary stop resumable with only checked files settled",
  async () => {
    const agw = holdControl();
    agw.holdPaths.add("b.ts");
    const { repo, port, store, manager } = await harness({ agw });
    const request = { targetDir: repo, streams: ["agw"] as DetectorId[] };
    const { id } = await manager.start(request);
    await waitFor("one checked", () =>
      store.files(id).some((b) => b.streams.get("agw") === "checked"),
    );
    await manager.stop(id);
    await waitForTerminal(store, id);
    const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
    expect(detail.status).toBe("stopped-manual");
    expect(detail.gates?.agw?.pendingFiles).toBe(1);
    expect(detail.coverage.agw).toMatchObject({ checked: 1, skipped: 0 });
    agw.release();
    await manager.start({ ...request, resumeFrom: id });
    await waitForTerminal(store, id);
    expect(store.files(id).map((file) => file.streams.get("agw"))).toEqual(["checked", "checked"]);
  },
  SCAN_TIMEOUT_MS,
);

it.each([422, 409])(
  "preserves skipped streams after startup refusal %i",
  async (status) => {
    const controls = { agw: holdControl(), oss: holdControl() };
    holdEveryFileWithFailure(controls.agw);
    holdEveryFileWithFailure(controls.oss);
    const hooks: { version?: string; close?: () => Promise<void> } = {};
    const { dbPath, repo, port, store, manager } = await harness(controls, {}, hooks);
    const { id } = await manager.start({ targetDir: repo, streams: ["agw", "oss"] });
    await skipBothHeldStreams({ port, id, slowA: controls.agw, slowB: controls.oss });
    await waitForTerminal(store, id);
    const path = `/api/scans/${id}`;
    if (status === 422) Object.assign(hooks, { version: "changed" });
    else
      Object.assign(hooks, {
        close: async () => {
          expect((await post(port, `${path}/stop`, {})).status).toBe(202);
        },
      });
    const finish = () => post(port, `${path}/finish-skipped`, {});
    expect((await finish()).status).toBe(status);
    expect(store.getScan(id)?.streamState?.skipped).toEqual(["agw", "oss"]);
    expect(readPortablePayload(dbPath, id).summary.exitReason).toBe("aborted");
    Object.assign(hooks, { version: undefined, close: undefined });
    expect((await finish()).status).toBe(202);
    await waitFor("both checked", () => store.files(id).every(bothChecked));
  },
  SCAN_TIMEOUT_MS,
);

it.each([{ detectorId: "oss", ossTools: ["gitleaks"] }, { detectorId: "oss" }] as const)(
  "finishes only the missing OSS tool after fio completes for %j",
  async (request) => {
    const oss = holdControl();
    oss.holdPaths.add("b.ts");
    const { dbPath, repo, port, store, manager } = await harness({ oss });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await waitForTerminal(store, id);
    await manager.addStream(id, request);
    await waitFor("gitleaks held", () => oss.calls.includes("b.ts"));
    await manager.stop(id);
    await waitFor("stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
    oss.release();
    await manager.addStream(id, { detectorId: "oss", ossTools: ["fio"] });
    await waitFor("fio finished", () => store.scanRuns(id).at(-1)?.status === "completed");
    const detail = async () =>
      (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
    expect((await detail()).gates?.oss?.state).toBe("awaiting-finish");
    expect((await detail()).gates?.oss?.pendingTool).toBe("gitleaks");
    expect(readPortablePayload(dbPath, id).summary.exitReason).toBe("aborted");
    await manager.finishSkipped(id);
    await waitFor("tool finished", () => store.scanRuns(id).at(-1)?.status === "completed");
    expect(store.scanRuns(id).at(-1)?.streamKey).toBe("oss:gitleaks");
    expect((await detail()).gates?.oss?.state).toBe("ok");
    expect(readPortablePayload(dbPath, id).summary.exitReason).toBe("completed");
  },
  SCAN_TIMEOUT_MS,
);

const expectAbandonedRetry = async ({
  store,
  port,
  id,
  dbPath,
}: Pick<Harness, "store" | "port" | "dbPath"> & { readonly id: string }): Promise<void> => {
  const run = store.scanRuns(id).at(-1);
  if (run?.detectorFp === undefined || run.inputFp === undefined) throw new Error("missing retry");
  store.openStreamRun(id, "agw", run.detectorFp, run.inputFp);
  const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
  expect(detail.gates?.agw).toMatchObject({ state: "awaiting-finish", pendingFiles: 1 });
  expect(readPortablePayload(dbPath, id).summary.exitReason).toBe("aborted");
};

const skipGitleaks = async (withPi: boolean) => {
  const controls = { agw: holdControl(), oss: holdControl(), pi: holdControl() };
  // Keep one group open while the two skip requests reach the server.
  controls.agw.holdPaths.add("b.ts");
  holdEveryFileWithFailure(controls.oss);
  holdEveryFileWithFailure(controls.pi);
  const { repo, port, store, manager } = await harness(controls);
  const { id } = await manager.start({
    targetDir: repo,
    streams: withPi ? ["oss", "pi", "agw"] : ["oss", "agw"],
    ossTools: ["gitleaks"],
  });
  const path = `/api/scans/${id}`;
  await waitFor("oss held", () => controls.oss.calls.length >= 2);
  await forEachSequential(withPi ? ["oss", "pi"] : ["oss"], async (stream) => {
    expect((await post(port, `${path}/streams/${stream}/skip`, {})).status).toBe(200);
  });
  controls.agw.release();
  controls.oss.release();
  controls.pi.release();
  await waitForTerminal(store, id);
  const retry = holdControl();
  retry.holdPaths.add("b.ts");
  setField(controls, "oss", retry);
  setField(controls, "pi", holdControl());
  const finish = () => post(port, `${path}/finish-skipped`, {});
  return { finish, retry, store, id, manager, port };
};

it.each([false, true])(
  "finishes stopped gitleaks with pi skipped: %s",
  async (withPi) => {
    const { finish, retry, store, id, manager } = await skipGitleaks(withPi);
    expect((await finish()).status).toBe(202);
    await waitFor("held", () => retry.calls.includes("b.ts"));
    await manager.stop(id);
    await waitFor("stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
    retry.release();
    expect((await finish()).status).toBe(202);
    const expected = withPi
      ? ["oss:gitleaks", "oss:gitleaks", "pi"]
      : ["oss:gitleaks", "oss:gitleaks"];
    await waitFor(
      "all finished",
      () =>
        store.scanRuns(id).length === expected.length + 1 &&
        store.scanRuns(id).at(-1)?.status === "completed",
    );
    const jobs = store.scanRuns(id).slice(1);
    expect(jobs.map((run) => run.streamKey).toSorted()).toEqual(expected);
    expect(jobs.slice(1).every((run) => run.status === "completed")).toBe(true);
    const streams = withPi ? ["oss", "pi"] : ["oss"];
    const checked = (file: HistoryFileRow) =>
      streams.every((stream) => file.streams.get(stream) === "checked");
    expect(store.files(id).filter(checked)).toHaveLength(2);
  },
  SCAN_TIMEOUT_MS,
);

const addFio = async (scenario: Awaited<ReturnType<typeof skipGitleaks>>, stop: boolean) => {
  const { manager, store, id, retry, finish } = scenario;
  await manager.addStream(id, { detectorId: "oss", ossTools: ["fio"] });
  await waitFor(
    "fio held",
    () => retry.calls.includes("b.ts") || store.scanRuns(id).at(-1)?.status !== "running",
  );
  expect(retry.calls).toContain("b.ts");
  if (stop) {
    await manager.stop(id);
    await waitFor("fio stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
    retry.release();
    expect((await finish()).status).toBe(202);
  } else {
    retry.release();
  }
  await waitFor("fio done", () => store.scanRuns(id).at(-1)?.status !== "running");
  expect(store.scanRuns(id).at(-1)?.status).toBe("completed");
  expect(store.scanRuns(id).at(-1)?.streamKey).toBe("oss:fio");
};

it.each([false, true])(
  "keeps skipped gitleaks pending after adding fio (stop: %s)",
  async (stop) => {
    const scenario = await skipGitleaks(false);
    const { finish, retry, store, id, port } = scenario;
    const detail = async () =>
      (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
    const gitleaks = () => store.scanRuns(id).filter((run) => run.streamKey === "oss:gitleaks");
    await addFio(scenario, stop);
    expect(gitleaks()).toHaveLength(0);
    const beforeFinish = retry.calls.length;
    expect((await detail()).gates?.oss?.state).toBe("awaiting-finish");
    expect((await detail()).gates?.oss?.pendingTool).toBe("gitleaks");
    expect((await finish()).status).toBe(202);
    await waitFor("gitleaks done", () => store.scanRuns(id).at(-1)?.status !== "running");
    expect(store.scanRuns(id).at(-1)).toMatchObject({
      streamKey: "oss:gitleaks",
      status: "completed",
    });
    expect(gitleaks()).toHaveLength(1);
    expect(retry.calls.slice(beforeFinish).toSorted()).toEqual(["a.ts", "b.ts"]);
    expect((await detail()).gates?.oss?.state).toBe("ok");
  },
  SCAN_TIMEOUT_MS,
);

it(
  "explains a missing repository without disclosing its path",
  async () => {
    const slowA = holdControl();
    const slowB = holdControl();
    holdEveryFileWithFailure(slowA);
    holdEveryFileWithFailure(slowB);
    const { repo, store, port, manager } = await harness({ agw: slowA, oss: slowB });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw", "oss"] });
    await skipBothHeldStreams({ port, id, slowA, slowB });
    await waitForTerminal(store, id);
    rmSync(repo, { recursive: true });
    const result = await post(port, `/api/scans/${id}/finish-skipped`, {});
    expect(result.status).toBe(422);
    const body = await result.text();
    expect(body).toContain("not-a-repo");
    expect(body).toContain("Repository folder is missing");
    expect(body).not.toContain(repo);
  },
  SCAN_TIMEOUT_MS,
);

const stoppedAdditions = ["agw", "pi", "oss"].flatMap((detectorId) =>
  ["finish-skipped", `streams/${detectorId}/retry`].map((action) => ({ detectorId, action })),
);

it.each(stoppedAdditions)(
  "accepts $action after stopping added $detectorId",
  async ({ detectorId, action }) => {
    const control = holdControl();
    control.holdPaths.add("b.ts");
    const { repo, store, manager, port } = await harness({ [detectorId]: control });
    const { id } = await manager.start({
      targetDir: repo,
      streams: [detectorId === "oss" ? "agw" : "oss"],
    });
    await waitForTerminal(store, id);
    await manager.addStream(id, { detectorId });
    await waitFor("held", () => control.calls.includes("b.ts"));
    await manager.stop(id);
    await waitFor("stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
    control.release();
    const path = `/api/scans/${id}`;
    const detail = (await (await get(port, path)).json()) as ApiScanDetail;
    expect(detail.gates?.[detectorId]?.state).toBe("awaiting-finish");
    expect((await post(port, `${path}/${action}`, {})).status).toBe(202);
    await waitFor("finished", () => store.scanRuns(id).at(-1)?.status === "completed");
    expect(store.getScan(id)?.streams).toContain(detectorId);
  },
  SCAN_TIMEOUT_MS,
);

it(
  "finishes a stopped gitleaks addition after resuming the original pi scan",
  expectResumeKeepsGitleaks,
  SCAN_TIMEOUT_MS,
);
