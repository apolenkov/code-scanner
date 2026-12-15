import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorId } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import { createStateCell, updateCell } from "../../../scan-command/state-cell.js";
import { setField } from "../../../test-utils/async-fixture/mutable-fixture.js";
import type { ApiScanDetail } from "../../cache-warning/dto.js";
import { createUiRunManager } from "../../resume/run-manager.js";
import type {
  Harness,
  SplitStep0004Context,
  SplitStep0006Context,
  SplitStep0013Context,
  SplitStep0015Context,
  StubControl,
} from "./helper-1.fixture.js";
import {
  agwKeys,
  env,
  get,
  holdControl,
  makeRepo,
  post,
  preflightDeps,
  roots,
  SCAN_TIMEOUT_MS,
  splitStep0001,
  splitStep0002,
  splitStep0005,
  splitStep0007,
  splitStep0012,
  stores,
  stubBuilders,
  TOKEN,
  waitFor,
  waitForStreamRun,
  waitForTerminal,
} from "./helper-1.fixture.js";

export const harness = async (
  controls: Readonly<Record<string, StubControl>>,
  managerEnv: NodeJS.ProcessEnv = {},
): Promise<Harness> => {
  const root = mkdtempSync(join(tmpdir(), "code-scanner-gates-"));
  roots.push(root);
  const repo = await makeRepo(root);
  const dbPath = join(root, "history.db");
  const store = openHistory(dbPath);
  stores.push(store);
  const manager = createUiRunManager({
    store,
    historyPath: dbPath,
    env: { ...env(), ...managerEnv },
    preflightDeps,
    buildDetectors: stubBuilders(controls),
  });
  return splitStep0001({ manager, root, store, repo });
};

async function splitStep0003(
  store: import("@codescan/history").HistoryStore,
  id: string,
  port: number,
): Promise<void> {
  const keysBefore = new Set(store.completedKeys(id));
  expect(agwKeys(store, id)).toHaveLength(1);
  const detail = (await (await get(port, `/api/scans/${id}`)).json()) as ApiScanDetail;
  expect(detail.gates?.agw?.state).toBe("errors");
  const retry = await post(port, `/api/scans/${id}/streams/agw/retry`, {});
  expect(retry.status).toBe(202);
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
}

async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { slowB, store, id, port } = splitContext;
  slowB.release();
  await waitForTerminal(store, id);
  expect(store.getScan(id)?.streamState).toEqual({
    skipped: ["agw", "oss"],
  });
  const finished = await post(port, `/api/scans/${id}/finish-skipped`, {});
  expect(finished.status).toBe(202);
  await waitForStreamRun(store, id, "agw");
  await waitForStreamRun(store, id, "oss");
  await waitFor("flags cleared", () => store.getScan(id)?.streamState === undefined);
  store.files(id).forEach((file) => {
    {
      expect(file.streams.get("agw")).toBe("checked");
      expect(file.streams.get("oss")).toBe("checked");
    }
  });
}

async function splitStep0006(splitContext: SplitStep0006Context): Promise<void> {
  const { started, slowA, port, slowB, store } = splitContext;
  const { id } = (await started.json()) as { id: string };
  await waitFor("agw held", () => slowA.calls.length >= 2);
  expect(await post(port, `/api/scans/${id}/streams/agw/skip`, {}).then((res) => res.status)).toBe(
    200,
  );
  await waitFor("oss held", () => slowB.calls.length >= 2);
  expect(await post(port, `/api/scans/${id}/streams/oss/skip`, {}).then((res) => res.status)).toBe(
    200,
  );
  setField(slowA, "released", true);
  setField(slowB, "released", true);
  slowA.release();
  await splitStep0004({ slowB, store, id, port });
}

export async function splitStep0008(slow: StubControl): Promise<void> {
  slow.holdPaths.add("a.ts");
  slow.holdPaths.add("b.ts");
  setField(slow, "failHeld", true);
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
  await splitStep0002({ slow, store, id, port });
}

async function splitStep0010(): Promise<void> {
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
  await splitStep0003(store, id, port);
}

async function splitStep0011(slowA: StubControl): Promise<void> {
  slowA.holdPaths.add("a.ts");
  slowA.holdPaths.add("b.ts");
  setField(slowA, "failHeld", true);
  const slowB = holdControl();
  slowB.holdPaths.add("a.ts");
  slowB.holdPaths.add("b.ts");
  setField(slowB, "failHeld", true);
  const { repo, store, port } = await harness({
    agw: slowA,
    oss: slowB,
  });
  const started = await post(port, "/api/scans", {
    targetDir: repo,
    streams: ["agw", "oss"],
  });
  await splitStep0006({ started, slowA, port, slowB, store });
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { progress, slow, store, id } = splitContext;
  const reader = progress.body?.getReader();
  if (reader === undefined) throw new Error("no SSE body");
  const decoder = new TextDecoder();
  const text = createStateCell("");
  const readChunks = async (): Promise<void> => {
    const chunk = (await reader.read()) as {
      readonly done: boolean;
      readonly value?: Uint8Array;
    };
    if (chunk.value !== undefined)
      updateCell(text, (currentValue) => currentValue + decoder.decode(chunk.value));
    if (!text.get().includes("\ndata: ") && !chunk.done) await readChunks();
  };
  await splitStep0007({ readChunks, reader, text, slow, store, id });
}

function splitStep0014(): void {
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
      await splitStep0013({ progress, slow, store, id });
    },
    SCAN_TIMEOUT_MS,
  );
}

async function splitStep0015(splitContext: SplitStep0015Context): Promise<void> {
  const { started, store, port, repo } = splitContext;
  const { id } = (await started.json()) as { id: string };
  await waitForTerminal(store, id);
  const skipDone = await post(port, `/api/scans/${id}/streams/oss/skip`, {});
  expect(skipDone.status).toBe(409);
  expect(skipDone.headers.get("content-type")).toContain("application/json");
  const skipUnknown = await post(port, `/api/scans/${id}/streams/nope/skip`, {});
  expect(skipUnknown.status).toBe(422);
  const retryUnknown = await post(port, `/api/scans/${id}/streams/nope/retry`, {});
  expect(retryUnknown.status).toBe(422);
  const retryClean = await post(port, `/api/scans/${id}/streams/oss/retry`, {});
  expect(retryClean.status).toBe(422);
  const malformed = await post(port, `/api/scans/${id}/streams/%2F/retry`, {});
  await splitStep0005({ malformed, port, repo, store });
}

function splitStep0016(): void {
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
      await splitStep0015({ started, store, port, repo });
    },
    SCAN_TIMEOUT_MS,
  );
  splitStep0014();
}

export function splitStep0017(): void {
  it(
    "retry re-runs only the tails",
    async () => {
      await splitStep0010();
    },
    SCAN_TIMEOUT_MS,
  );
  it(
    "finish-skipped chains every skipped stream",
    async () => {
      const slowA = holdControl();
      await splitStep0011(slowA);
    },
    SCAN_TIMEOUT_MS,
  );
  splitStep0016();
}

export async function splitStep0018(): Promise<void> {
  const slow = holdControl();
  slow.holdPaths.add("a.ts");
  slow.holdPaths.add("b.ts");
  setField(slow, "failHeld", true);
  const fast = holdControl();
  const { repo, store, manager } = await harness({ agw: slow, oss: fast });
  const { id } = await manager.start({
    targetDir: repo,
    streams: ["agw", "oss"] as DetectorId[],
  });
  await splitStep0012({ slow, manager, id, store, repo });
}
