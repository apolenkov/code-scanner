import type { DetectorId } from "@codescan/core";
import { expect } from "vitest";

import { createStateCell, updateCell } from "../../../state/state-cell.js";
import { setField } from "../../../test-utils/scan/mutable-fixture.js";
import { HTTP_STATUS } from "../../../test-utils/scan/test-values.fixture.js";
import type { ApiScanDetail, ProgressDto } from "../../contract/dto.js";
import {
  agwKeys,
  AUTH_HEADERS,
  get,
  type Harness,
  harness,
  holdControl,
  post,
  type StubControl,
  waitFor,
  waitForStreamRun,
  waitForTerminal,
} from "./harness.fixture.js";

interface SkippedAgwOutcomeInput {
  readonly slow: StubControl;
  readonly store: Harness["store"];
  readonly id: string;
  readonly port: number;
}

export const expectAgwSkippedOutcome = async ({
  slow,
  store,
  id,
  port,
}: SkippedAgwOutcomeInput): Promise<void> => {
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.status).toBe("completed");
  expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
  expect(agwKeys(store, id)).toEqual([]);
  expect([...store.completedKeys(id)].some((key) => key.endsWith("|oss"))).toBe(true);
  store.files(id).forEach((file) => {
    expect(file.streams.get("agw")).toBe("skipped");
    expect(file.streams.get("oss")).toBe("checked");
  });
  const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
  expect(detail.gates?.agw?.state).toBe("awaiting-finish");
  expect(detail.gates?.oss?.state).toBe("ok");
};

interface PartiallyCheckedSkipInput {
  readonly port: number;
  readonly repo: string;
  readonly slow: StubControl;
  readonly store: Harness["store"];
}

export const expectPartiallyCheckedSkip = async ({
  port,
  repo,
  slow,
  store,
}: PartiallyCheckedSkipInput): Promise<void> => {
  const started = await post(port, "/api/scans", {
    targetDir: repo,
    streams: ["agw", "oss"],
  });
  expect(started.status).toBe(HTTP_STATUS.created);
  const { id } = (await started.json()) as { id: string };
  await waitFor("agw held on b.ts", () => slow.calls.includes("b.ts"));
  await waitFor("a.ts landed", () => store.consolidatedFiles(id).length > 0);
  const skipped = await post(port, `/api/scans/${id}/streams/agw/skip`, {});
  expect(skipped.status).toBe(HTTP_STATUS.ok);
  expect(await skipped.json()).toEqual({ skipped: "agw" });
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.status).toBe("completed");
  expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
};

interface ResumeKeepsSkippedInput {
  readonly slow: StubControl;
  readonly manager: Harness["manager"];
  readonly id: string;
  readonly store: Harness["store"];
  readonly repo: string;
}

export const expectResumeKeepsSkipped = async ({
  slow,
  manager,
  id,
  store,
  repo,
}: ResumeKeepsSkippedInput): Promise<void> => {
  await waitFor("both agw calls held", () => slow.calls.length >= 2);
  await manager.skipStream(id, "agw");
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
  const callsBefore = slow.calls.length;
  await manager.start({
    targetDir: repo,
    streams: ["agw", "oss"] as DetectorId[],
    resumeFrom: id,
  });
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.streamState).toEqual({ skipped: ["agw"] });
  expect(slow.calls).toHaveLength(callsBefore);
  expect(agwKeys(store, id)).toEqual([]);
};

interface RetryTailsInput {
  readonly store: Harness["store"];
  readonly id: string;
  readonly port: number;
}

export const expectRetryReRunsTails = async ({
  store,
  id,
  port,
}: RetryTailsInput): Promise<void> => {
  const keysBefore = new Set(store.completedKeys(id));
  expect(agwKeys(store, id)).toHaveLength(1);
  const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
  expect(detail.gates?.agw?.state).toBe("errors");
  const retry = await post(port, `/api/scans/${id}/streams/agw/retry`, {});
  expect(retry.status).toBe(HTTP_STATUS.accepted);
  const { jobId } = (await retry.json()) as { jobId: number };
  expect(typeof jobId).toBe("number");
  await waitForStreamRun(store, id, "agw");
  const keysAfter = store.completedKeys(id);
  const grown = [...keysAfter].filter((key) => !keysBefore.has(key));
  expect(grown.length).toBeGreaterThan(0);
  expect(grown.every((key) => key.endsWith("|agw"))).toBe(true);
  const retried = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
  expect(retried.gates?.agw?.state).toBe("ok");
  expect(store.files(id).every((file) => file.streams.get("agw") === "checked")).toBe(true);
};

interface SkipBothHeldStreamsInput {
  readonly port: number;
  readonly id: string;
  readonly slowA: StubControl;
  readonly slowB: StubControl;
}

export const skipBothHeldStreams = async ({
  port,
  id,
  slowA,
  slowB,
}: SkipBothHeldStreamsInput): Promise<void> => {
  await waitFor("agw held", () => slowA.calls.length >= 2);
  expect(await post(port, `/api/scans/${id}/streams/agw/skip`, {}).then((res) => res.status)).toBe(
    HTTP_STATUS.ok,
  );
  await waitFor("oss held", () => slowB.calls.length >= 2);
  expect(await post(port, `/api/scans/${id}/streams/oss/skip`, {}).then((res) => res.status)).toBe(
    HTTP_STATUS.ok,
  );
  setField(slowA, "released", true);
  setField(slowB, "released", true);
  slowA.release();
  slowB.release();
};

interface FinishedSkippedOutcomeInput {
  readonly store: Harness["store"];
  readonly id: string;
  readonly port: number;
}

export const expectFinishedSkippedOutcome = async ({
  store,
  id,
  port,
}: FinishedSkippedOutcomeInput): Promise<void> => {
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.streamState).toEqual({
    skipped: ["agw", "oss"],
  });
  const finished = await post(port, `/api/scans/${id}/finish-skipped`, {});
  expect(finished.status).toBe(HTTP_STATUS.accepted);
  await waitForStreamRun(store, id, "agw");
  await waitForStreamRun(store, id, "oss");
  await waitFor("flags cleared", () => store.getScan(id)?.streamState === undefined);
  store.files(id).forEach((file) => {
    expect(file.streams.get("agw")).toBe("checked");
    expect(file.streams.get("oss")).toBe("checked");
  });
};

interface InvalidGateRequestsInput {
  readonly started: Response;
  readonly store: Harness["store"];
  readonly port: number;
}

export const expectInvalidGateRequestsRejected = async ({
  started,
  store,
  port,
}: InvalidGateRequestsInput): Promise<void> => {
  const { id } = (await started.json()) as { id: string };
  await waitForTerminal(store, id);
  const skipDone = await post(port, `/api/scans/${id}/streams/oss/skip`, {});
  expect(skipDone.status).toBe(HTTP_STATUS.conflict);
  expect(skipDone.headers.get("content-type")).toContain("application/json");
  const skipUnknown = await post(port, `/api/scans/${id}/streams/nope/skip`, {});
  expect(skipUnknown.status).toBe(HTTP_STATUS.unprocessable);
  const retryUnknown = await post(port, `/api/scans/${id}/streams/nope/retry`, {});
  expect(retryUnknown.status).toBe(HTTP_STATUS.unprocessable);
  const retryClean = await post(port, `/api/scans/${id}/streams/oss/retry`, {});
  expect(retryClean.status).toBe(HTTP_STATUS.unprocessable);
  const malformed = await post(port, `/api/scans/${id}/streams/%2F/retry`, {});
  expect(malformed.status).toBe(HTTP_STATUS.unprocessable);
};

interface BusyRetryInput {
  readonly port: number;
  readonly repo: string;
  readonly store: Harness["store"];
}

export const expectBusyRetryAndForeignOriginRejected = async ({
  port,
  repo,
  store,
}: BusyRetryInput): Promise<void> => {
  const second = await post(port, "/api/scans", {
    targetDir: repo,
    streams: ["oss"],
  });
  const running = (await second.json()) as { id: string };
  const retryBusy = await post(port, `/api/scans/${running.id}/streams/oss/retry`, {});
  expect(retryBusy.status).toBe(HTTP_STATUS.conflict);
  const foreign = await post(
    port,
    `/api/scans/${running.id}/streams/oss/skip`,
    {},
    { ...AUTH_HEADERS, origin: "http://evil.test" },
  );
  expect(foreign.status).toBe(HTTP_STATUS.forbidden);
  await waitForTerminal(store, running.id);
};

const readProgressDataLine = async (progress: Response): Promise<string | undefined> => {
  const reader = progress.body?.getReader();
  if (reader === undefined) throw new Error("no SSE body");
  const decoder = new TextDecoder();
  const text = createStateCell("");
  const readChunks = async (): Promise<void> => {
    const chunk = (await reader.read()) as {
      readonly done: boolean;
      readonly value?: Uint8Array;
    };
    if (chunk.value !== undefined) {
      updateCell(text, (currentValue) => currentValue + decoder.decode(chunk.value));
    }
    if (!text.get().includes("\ndata: ") && !chunk.done) await readChunks();
  };
  await readChunks();
  await reader.cancel();
  return text
    .get()
    .split("\n")
    .find((entry) => entry.startsWith("data: "));
};

interface LiveGateProgressInput {
  readonly progress: Response;
  readonly slow: StubControl;
  readonly store: Harness["store"];
  readonly id: string;
}

export const expectLiveGateProgress = async ({
  progress,
  slow,
  store,
  id,
}: LiveGateProgressInput): Promise<void> => {
  const line = await readProgressDataLine(progress);
  expect(line).toBeDefined();
  const data = JSON.parse(String(line).slice("data: ".length)) as ProgressDto;
  expect(data.gates?.agw?.state).toBe("running");
  setField(slow, "released", true);
  slow.release();
  await waitForTerminal(store, id);
};

export const expectResumeKeepsGitleaks = async (): Promise<void> => {
  const pi = holdControl();
  const oss = holdControl();
  pi.holdPaths.add("b.ts");
  oss.holdPaths.add("b.ts");
  const { repo, manager, store, port } = await harness({ oss, pi });
  const request = { targetDir: repo, streams: ["pi"] };
  const { id } = await manager.start(request);
  await waitFor("pi held", () => pi.calls.includes("b.ts"));
  await manager.stop(id);
  await waitForTerminal(store, id);
  pi.release();
  await manager.addStream(id, { detectorId: "oss", ossTools: ["gitleaks"] });
  await waitFor("gitleaks held", () => oss.calls.includes("b.ts"));
  await manager.stop(id);
  await waitFor("gitleaks stopped", () => store.scanRuns(id).at(-1)?.status === "stopped-manual");
  oss.release();
  await manager.addStream(id, { detectorId: "oss", ossTools: ["fio"] });
  await waitFor("fio done", () => store.scanRuns(id).at(-1)?.status === "completed");
  await manager.start({ ...request, resumeFrom: id });
  await waitForTerminal(store, id);
  const path = `/api/scans/${id}`;
  const detail = (await (await get(port, path)).json()) as ApiScanDetail;
  expect(detail.gates?.oss?.pendingTool).toBe("gitleaks");
  expect((await post(port, `${path}/finish-skipped`, {})).status).toBe(HTTP_STATUS.accepted);
  await waitFor("finished", () => store.scanRuns(id).at(-1)?.status === "completed");
  expect(store.scanRuns(id).at(-1)?.streamKey).toBe("oss:gitleaks");
};
