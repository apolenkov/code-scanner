import { request } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import { setField, updateField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { completedGroup, scanInput } from "../../test-utils/ui-api/ui-fixtures.js";
import {
  cleanupFixtures,
  errorCode,
  fakeManager,
  raw,
  serve,
  SSE_HEADERS,
  storeWith,
} from "../../test-utils/ui-api/ui-server.fixture.js";
import { createMutableArray, createMutableMap } from "../lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiRunManager } from "../resume/run-manager.js";

const readSseUntilClose = (port: number, path: string): Promise<string> =>
  new Promise((resolveSse, rejectSse) => {
    const req = request({ host: "127.0.0.1", port, path, headers: SSE_HEADERS }, (res) => {
      const chunks = createMutableArray<Buffer>();
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolveSse(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("error", rejectSse);
    req.end();
  });

afterEach(cleanupFixtures);

describe("GET /api/scans/:id/progress (SSE)", () => {
  it("enriches subscribed progress with current gate state and retry attempts", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.recordGroup("scan-1", completedGroup({ perStream: [["agw", "error"]] }));
      s.finishScan("scan-1", "completed", null, 2000);
    });
    await splitStep0009(store);
  });

  it("updates gates and exact intersection over SSE during a silent foreign retry", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput({ streams: ["agw", "oss"] }));
      s.recordGroup(
        "scan-1",
        completedGroup({
          perStream: [["agw", "error"]],
        }),
      );
      s.finishScan("scan-1", "completed", null, Date.now());
    });
    const owner = store.acquireRun("scan-1", "foreign-review-owner", 45_000);
    if (owner === undefined) throw new Error("expected the foreign lease");
    const runId = store.openStreamRun("scan-1", "agw", "agw@1", "subset-fp", {
      owner,
    });
    const active = { runId, stream: "agw" };
    await splitStep0008({ store, owner, runId, active });
  });

  splitStep0015();
});

function caseSetup0013(): ReturnType<typeof fakeManager> {
  return fakeManager({
    progress: vi.fn(() => ({
      done: 0,
      total: 3,
      perStream: {},
      phase: { name: "scan" },
      at: 1,
    })),
  });
}

async function caseStep0014(port: number, manager: ReturnType<typeof fakeManager>): Promise<void> {
  await new Promise<void>((resolveSse) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" }, (res) => {
      res.on("data", () => {
        req.destroy();
        resolveSse();
      });
    });
    req.end();
  });
  await vi.waitFor(() => {
    expect(manager.unsubscribeSpies("scan-1")).toBe(1);
  });
}

function caseSetup0010(): import("@codescan/history").HistoryStore {
  return storeWith((s) => {
    s.openScan(scanInput());
    s.updateProgress("scan-1", 2, 3);
  });
}

async function caseSetup0011(port: number): Promise<string> {
  return await new Promise<string>((resolveSse) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" }, (res) => {
      const chunks = createMutableArray<Buffer>();
      res.on("data", (c: Buffer) => {
        chunks.push(c);
        if (Buffer.concat(chunks).toString("utf8").includes("event: progress")) {
          req.destroy();
          resolveSse(Buffer.concat(chunks).toString("utf8"));
        }
      });
    });
    req.end();
  });
}

function caseStep0012(body: string): void {
  expect(body).toContain('"done":2');
  expect(body).toContain('"total":3');
}

async function splitStep0001(
  manager: ReturnType<typeof import("../../test-utils/ui-api/ui-server.fixture.js").fakeManager>,
  bodyPromise: Promise<string>,
): Promise<void> {
  manager.emit("scan-1", {
    type: "done",
    data: { status: "completed", at: 4000 },
  });
  const body = await bodyPromise;
  expect(body).toContain('"checkedByAll":0');
  expect(body).toContain('"checkedByAll":1');
  expect(body).toContain('"attempt":1');
  expect(body).toContain('"attempt":2');
  expect(body).toContain('"state":"ok"');
  expect(body).toContain('"errors":0');
  expect(body.match(/event: progress/gu)).toHaveLength(2);
  expect(body).toContain("event: done");
}

interface SplitStep0002Context {
  readonly active: { runId: number; stream: string };
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly snapshot: import("@codescan/history").ScanProgressRecord | undefined;
  readonly observed: { body: string };
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { active, store, owner, snapshot, observed } = splitContext;
  setField(
    active,
    "runId",
    store.openStreamRun("scan-1", "oss", "oss@1", "oss-subset-fp", { owner }),
  );
  setField(active, "stream", "oss");
  store.recordGroup("scan-1", completedGroup({ perStream: [["oss", "checked"]] }), {
    owner,
    runId: active.runId,
  });
  expect(store.getScan("scan-1")?.progress).toEqual(snapshot);
  await vi.waitFor(() => expect(observed.body).toContain('"checkedByAll":1'));
  expect(observed.body.match(/event: progress/gu)).toHaveLength(3);
  expect(observed.body).not.toContain("src/hr/payroll.ts");
}

function splitStep0003(
  res: import("node:http").IncomingMessage,
  manager: ReturnType<typeof import("../../test-utils/ui-api/ui-server.fixture.js").fakeManager>,
  resolveSse: (value: string | PromiseLike<string>) => void,
): void {
  const chunks = createMutableArray<Buffer>();
  res.on("data", (c: Buffer) => {
    chunks.push(c);
    const text = Buffer.concat(chunks).toString("utf8");
    if (text.includes("event: progress") && !text.includes("event: done")) {
      manager.emit("scan-1", {
        type: "done",
        data: { status: "stopped-manual", at: 999 },
      });
    }
  });
  res.on("end", () => resolveSse(Buffer.concat(chunks).toString("utf8")));
}

interface SplitStep0004Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly manager: ReturnType<
    typeof import("../../test-utils/ui-api/ui-server.fixture.js").fakeManager
  >;
  readonly attempts: import("../lifecycle/mutable-collections.js").MutableMap<string, number>;
  readonly progress: {
    done: number;
    total: number;
    perStream: Record<string, never>;
    phase: { name: string };
    at: number;
  };
}
async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { store, manager, attempts, progress } = splitContext;
  const { port } = await serve({
    store: uiReadStoreFrom(store),
    runManager: manager,
  });
  const bodyPromise = readSseUntilClose(port, "/api/scans/scan-1/progress");
  await vi.waitFor(() => expect(manager.subscriberCount("scan-1")).toBe(1));
  store.recordGroup("scan-1", completedGroup());
  attempts.set("agw", 2);
  manager.emit("scan-1", {
    type: "progress",
    data: { ...progress, done: 1, at: 3000 },
  });
  await splitStep0001(manager, bodyPromise);
}

interface SplitStep0005Context {
  readonly observed: { body: string };
  readonly store: import("@codescan/history").HistoryStore;
  readonly active: { runId: number; stream: string };
  readonly owner: string;
  readonly snapshot: import("@codescan/history").ScanProgressRecord | undefined;
}
async function splitStep0005(splitContext: SplitStep0005Context): Promise<void> {
  const { observed, store, active, owner, snapshot } = splitContext;
  await vi.waitFor(() => expect(observed.body.match(/event: progress/gu)).toHaveLength(2));
  const gateOnly = observed.body
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as unknown)
    .at(-1);
  expect(gateOnly).toMatchObject({
    checkedByAll: 0,
    gates: { agw: { errors: 0, pendingFiles: 0, state: "ok" } },
  });
  store.finishScanRun(active.runId, {
    owner,
    status: "completed",
    markStream: active.stream,
  });
  await splitStep0002({ active, store, owner, snapshot, observed });
}

async function splitStep0006(
  port: number,
  manager: ReturnType<typeof import("../../test-utils/ui-api/ui-server.fixture.js").fakeManager>,
): Promise<void> {
  const body = await new Promise<string>((resolveSse, rejectSse) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" }, (res) => {
      splitStep0003(res, manager, resolveSse);
    });
    req.on("error", rejectSse);
    req.end();
  });
  expect(body).toContain("event: progress");
  expect(body).toContain('"done":5');
  expect(body).toContain("event: done");
  expect(body).toContain('"status":"stopped-manual"');
  expect(manager.subscribe).toHaveBeenCalledWith("scan-1", expect.any(Function));
}

interface SplitStep0007Context {
  readonly observed: { body: string };
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly runId: number;
  readonly active: { runId: number; stream: string };
  readonly stream: import("node:http").ClientRequest;
}
async function splitStep0007(splitContext: SplitStep0007Context): Promise<void> {
  const { observed, store, owner, runId, active, stream } = splitContext;
  try {
    await vi.waitFor(() => expect(observed.body).toContain('"checkedByAll":0'));
    const snapshot = store.getScan("scan-1")?.progress;
    store.recordGroup("scan-1", completedGroup({ perStream: [["agw", "checked"]] }), {
      owner,
      runId,
    });
    expect(store.getScan("scan-1")?.progress).toEqual(snapshot);
    await splitStep0005({ observed, store, active, owner, snapshot });
  } finally {
    store.finishScanRun(active.runId, {
      owner,
      status: "completed",
      markStream: active.stream,
    });
    store.releaseRun(owner);
    try {
      await vi.waitFor(() => expect(observed.body).toContain("event: done"));
    } finally {
      stream.destroy();
    }
  }
}

interface SplitStep0008Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly runId: number;
  readonly active: { runId: number; stream: string };
}
async function splitStep0008(splitContext: SplitStep0008Context): Promise<void> {
  const { store, owner, runId, active } = splitContext;
  const manager = createUiRunManager({ store, pollIntervalMs: 25 });
  const { port } = await serve({
    store: uiReadStoreFrom(store),
    runManager: manager,
  });
  const observed = { body: "" };
  const stream = request({ host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" }, (res) => {
    res.on("data", (chunk: Buffer) => {
      updateField(observed, "body", (currentValue) => currentValue + chunk.toString("utf8"));
    });
  });
  stream.end();
  await splitStep0007({ observed, store, owner, runId, active, stream });
}

async function splitStep0009(store: import("@codescan/history").HistoryStore): Promise<void> {
  const progress = {
    done: 0,
    total: 1,
    perStream: {},
    phase: { name: "scan" },
    at: 2000,
  };
  const attempts = createMutableMap<string, number>([["agw", 1]]);
  const manager = fakeManager({
    progress: () => progress,
    retryAttempts: () => attempts,
    retryMaxAttempts: 3,
  });
  await splitStep0004({ store, manager, attempts, progress });
}

async function splitStep0010(store: import("@codescan/history").HistoryStore): Promise<void> {
  const progress = {
    done: 5,
    total: 9,
    perStream: { oss: { checked: 5, skipped: 0, errors: 0 } },
    phase: { name: "scan" },
    at: 777,
  };
  const manager = fakeManager({ progress: vi.fn(() => progress) });
  const { port } = await serve({
    store: uiReadStoreFrom(store),
    runManager: manager,
  });
  await splitStep0006(port, manager);
}

function splitStep0011(): void {
  it("progress on unknown scan → 404 JSON (not SSE)", async () => {
    const { port } = await serve();
    const res = await raw(port, {
      path: "/api/scans/ghost/progress",
      headers: SSE_HEADERS,
    });
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe("not-found");
  });
}

function splitStep0012(): void {
  it("client disconnect unsubscribes the runManager listener", async () => {
    const store = storeWith((s) => s.openScan(scanInput()));
    const manager = caseSetup0013();
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    await caseStep0014(port, manager);
  });
  splitStep0011();
}

function splitStep0013(): void {
  it("foreign-owned running scan → snapshot progress from store counters", async () => {
    const store = caseSetup0010();
    const manager = fakeManager();
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    const body = await caseSetup0011(port);
    caseStep0012(body);
  });
  splitStep0012();
}

function splitStep0014(): void {
  it("activeJob: streams live events even when scan row is terminal", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.finishScan("scan-1", "stopped-deadline", null, 2000);
    });
    await splitStep0010(store);
  });
  splitStep0013();
}

function splitStep0015(): void {
  it("terminal stopped-deadline scan → done status and close", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.finishScan("scan-1", "stopped-deadline", null, 2000);
    });
    const { port } = await serve({ store: uiReadStoreFrom(store) });
    const body = await readSseUntilClose(port, "/api/scans/scan-1/progress");
    expect(body).toContain("event: done");
    expect(body).toContain('"status":"stopped-deadline"');
  });
  splitStep0014();
}
