import { type ClientRequest, request } from "node:http";

import type { HistoryStore } from "@codescan/history";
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
import type { ProgressDto } from "../cache-warning/dto.js";
import {
  createMutableArray,
  createMutableMap,
  type MutableMap,
} from "../lifecycle/mutable-collections.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiRunManager } from "../resume/run-manager.js";
import type { RunManager } from "../resume/run-operations.js";

type FakeManager = ReturnType<typeof fakeManager>;

interface ProgressObservation {
  readonly observed: { body: string };
  readonly stream: ClientRequest;
}

interface ActiveRun {
  runId: number;
  stream: string;
}

interface ForeignRetrySetup {
  readonly store: HistoryStore;
  readonly owner: string;
  readonly active: ActiveRun;
}

interface ForeignRetryContext extends ForeignRetrySetup, ProgressObservation {}

const readSseUntilClose = (port: number, path: string): Promise<string> =>
  new Promise((resolveSse, rejectSse) => {
    const req = request({ host: "127.0.0.1", port, path, headers: SSE_HEADERS }, (res) => {
      const chunks = createMutableArray<Buffer>();
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        resolveSse(Buffer.concat(chunks).toString("utf8"));
      });
    });
    req.on("error", rejectSse);
    req.end();
  });

const startProgressObservation = async (
  store: HistoryStore,
  manager: RunManager,
): Promise<ProgressObservation> => {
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
  return { observed, stream };
};

interface RetryingStreamOptions {
  readonly store: HistoryStore;
  readonly progress: ProgressDto;
  readonly attempts: MutableMap<string, number>;
}

const openRetryingProgressStream = async (
  options: RetryingStreamOptions,
): Promise<{ readonly manager: FakeManager; readonly body: Promise<string> }> => {
  const manager = fakeManager({
    progress: () => options.progress,
    retryAttempts: () => options.attempts,
    retryMaxAttempts: 3,
  });
  const { port } = await serve({
    store: uiReadStoreFrom(options.store),
    runManager: manager,
  });
  const body = readSseUntilClose(port, "/api/scans/scan-1/progress");
  await vi.waitFor(() => {
    expect(manager.subscriberCount("scan-1")).toBe(1);
  });
  options.store.recordGroup("scan-1", completedGroup());
  options.attempts.set("agw", 2);
  manager.emit("scan-1", {
    type: "progress",
    data: { ...options.progress, done: 1, at: 3000 },
  });
  return { manager, body };
};

const expectEnrichedProgressBody = (body: string): void => {
  expect(body).toContain('"checkedByAll":0');
  expect(body).toContain('"checkedByAll":1');
  expect(body).toContain('"attempt":1');
  expect(body).toContain('"attempt":2');
  expect(body).toContain('"state":"ok"');
  expect(body).toContain('"errors":0');
  expect(body.match(/event: progress/gu)).toHaveLength(2);
  expect(body).toContain("event: done");
};

const createForeignRetry = (): ForeignRetrySetup => {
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
  const runId = store.openStreamRun("scan-1", "agw", "agw@1", "subset-fp", { owner });
  return { store, owner, active: { runId, stream: "agw" } };
};

const recordAgwRetryAndCheckSnapshot = async (context: ForeignRetryContext) => {
  const { store, owner, active, observed } = context;
  await vi.waitFor(() => {
    expect(observed.body).toContain('"checkedByAll":0');
  });
  const snapshot = store.getScan("scan-1")?.progress;
  store.recordGroup("scan-1", completedGroup({ perStream: [["agw", "checked"]] }), {
    owner,
    runId: active.runId,
  });
  expect(store.getScan("scan-1")?.progress).toEqual(snapshot);
  return snapshot;
};

const expectAgwGateFrame = async (observed: { readonly body: string }): Promise<void> => {
  await vi.waitFor(() => {
    expect(observed.body.match(/event: progress/gu)).toHaveLength(2);
  });
  const gateOnly = observed.body
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as unknown)
    .at(-1);
  expect(gateOnly).toMatchObject({
    checkedByAll: 0,
    gates: { agw: { errors: 0, pendingFiles: 0, state: "ok" } },
  });
};

const startOssRetry = (context: ForeignRetryContext): void => {
  const { store, owner, active } = context;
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
};

const expectIntersectionComplete = async (observed: { readonly body: string }): Promise<void> => {
  await vi.waitFor(() => {
    expect(observed.body).toContain('"checkedByAll":1');
  });
  expect(observed.body.match(/event: progress/gu)).toHaveLength(3);
  expect(observed.body).not.toContain("src/hr/payroll.ts");
};

const finishObservedStream = async (context: ForeignRetryContext): Promise<void> => {
  const { store, owner, active, observed, stream } = context;
  store.finishScanRun(active.runId, {
    owner,
    status: "completed",
    markStream: active.stream,
  });
  store.releaseRun(owner);
  try {
    await vi.waitFor(() => {
      expect(observed.body).toContain("event: done");
    });
  } finally {
    stream.destroy();
  }
};

const readProgressStreamingDone = (port: number, manager: FakeManager): Promise<string> =>
  new Promise<string>((resolveSse, rejectSse) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" }, (res) => {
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
      res.on("end", () => {
        resolveSse(Buffer.concat(chunks).toString("utf8"));
      });
    });
    req.on("error", rejectSse);
    req.end();
  });

const readProgressUntilEvent = (port: number): Promise<string> =>
  new Promise<string>((resolveSse) => {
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

const disconnectAfterFirstProgress = (port: number): Promise<void> =>
  new Promise<void>((resolveSse) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/scans/scan-1/progress" }, (res) => {
      res.on("data", () => {
        req.destroy();
        resolveSse();
      });
    });
    req.end();
  });

afterEach(cleanupFixtures);

describe("progress SSE — enrichment", () => {
  it("enriches subscribed progress with current gate state and retry attempts", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.recordGroup("scan-1", completedGroup({ perStream: [["agw", "error"]] }));
      s.finishScan("scan-1", "completed", null, 2000);
    });
    const progress: ProgressDto = {
      done: 0,
      total: 1,
      perStream: {},
      phase: { name: "scan" },
      at: 2000,
    };
    const attempts = createMutableMap<string, number>([["agw", 1]]);
    const { manager, body: bodyPromise } = await openRetryingProgressStream({
      store,
      progress,
      attempts,
    });
    manager.emit("scan-1", {
      type: "done",
      data: { status: "completed", at: 4000 },
    });
    const body = await bodyPromise;
    expectEnrichedProgressBody(body);
  });
});

describe("progress SSE — foreign retry", () => {
  it("updates gates and exact intersection over SSE during a silent foreign retry", async () => {
    const { store, owner, active } = createForeignRetry();
    const manager = createUiRunManager({ store, pollIntervalMs: 25 });
    const observation = await startProgressObservation(store, manager);
    const context: ForeignRetryContext = { store, owner, active, ...observation };
    try {
      const snapshot = await recordAgwRetryAndCheckSnapshot(context);
      await expectAgwGateFrame(observation.observed);
      store.finishScanRun(active.runId, {
        owner,
        status: "completed",
        markStream: active.stream,
      });
      startOssRetry(context);
      expect(store.getScan("scan-1")?.progress).toEqual(snapshot);
      await expectIntersectionComplete(observation.observed);
    } finally {
      await finishObservedStream(context);
    }
  });
});

describe("progress SSE — terminal scan", () => {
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
});

describe("progress SSE — live events on terminal row", () => {
  it("activeJob: streams live events even when scan row is terminal", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.finishScan("scan-1", "stopped-deadline", null, 2000);
    });
    const progress: ProgressDto = {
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
    const body = await readProgressStreamingDone(port, manager);
    expect(body).toContain("event: progress");
    expect(body).toContain('"done":5');
    expect(body).toContain("event: done");
    expect(body).toContain('"status":"stopped-manual"');
    expect(manager.subscribe).toHaveBeenCalledWith("scan-1", expect.any(Function));
  });
});

describe("progress SSE — store snapshot", () => {
  it("foreign-owned running scan → snapshot progress from store counters", async () => {
    const store = storeWith((s) => {
      s.openScan(scanInput());
      s.updateProgress("scan-1", 2, 3);
    });
    const manager = fakeManager();
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    const body = await readProgressUntilEvent(port);
    expect(body).toContain('"done":2');
    expect(body).toContain('"total":3');
  });
});

describe("progress SSE — client disconnect", () => {
  it("client disconnect unsubscribes the runManager listener", async () => {
    const store = storeWith((s) => s.openScan(scanInput()));
    const manager = fakeManager({
      progress: vi.fn(() => ({
        done: 0,
        total: 3,
        perStream: {},
        phase: { name: "scan" },
        at: 1,
      })),
    });
    const { port } = await serve({
      store: uiReadStoreFrom(store),
      runManager: manager,
    });
    await disconnectAfterFirstProgress(port);
    await vi.waitFor(() => {
      expect(manager.unsubscribeSpies("scan-1")).toBe(1);
    });
  });
});

describe("progress SSE — unknown scan", () => {
  it("progress on unknown scan → 404 JSON (not SSE)", async () => {
    const { port } = await serve();
    const res = await raw(port, {
      path: "/api/scans/ghost/progress",
      headers: SSE_HEADERS,
    });
    expect(res.status).toBe(404);
    expect(errorCode(res)).toBe("not-found");
  });
});
