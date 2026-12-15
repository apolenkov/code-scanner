import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";

const fixtures = createMutableArray<Awaited<ReturnType<typeof queueFixture>>>();
const setup = async () => {
  const f = await queueFixture();
  fixtures.push(f);
  const start = (targetDir = f.repo) =>
    f.manager.queue.submit({ targetDir, streams: ["oss"], ossTools: ["fio"] });
  return { ...f, queue: f.manager.queue, start };
};
const ticketId = (body: unknown): string => {
  expect(body).toMatchObject({
    queued: true,
    ticketId: expect.any(String) as unknown,
  });
  return (body as { ticketId: string }).ticketId;
};
afterEach(async () => {
  await forEachSequential(fixtures.splice(0), async (f) => {
    await f.close();
  });
});

describe("UI scan queue lifecycle", { timeout: 30_000 }, () => {
  it("starts two requests serially and publishes ticket and active scan identities", async () => {
    const f = await setup();
    const first = await f.start();
    expect(first).toMatchObject({ id: expect.any(String) as unknown });
    await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
    const second = await f.start();
    const id = ticketId(second);
    expect(second).toMatchObject({ position: 1 });
    expect(f.queue.snapshot()).toMatchObject({
      active: {
        scanId: (first as { id: string }).id,
        targetDir: f.repo,
        repoName: "repo",
      },
      items: [
        {
          ticketId: id,
          position: 1,
          targetDir: f.repo,
          repoName: "repo",
          enqueuedAt: expect.any(Number) as unknown,
        },
      ],
    });
    await splitStep0001(f, id);
  });

  splitStep0005();
});

async function splitStep0001(
  f: {
    queue: import("../cache-warning/dto.js").UiScanQueue;
    start: (targetDir?: string) => Promise<import("./queue-dto.js").StartScanResult>;
    root: string;
    repo: string;
    store: ReturnType<typeof openHistory>;
    historyPath: string;
    manager: ReturnType<typeof import("../resume/run-manager.js").createUiRunManager>;
    managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
    closeStore: () => void;
    waiting: import("../lifecycle/mutable-array.js").MutableArray<() => void>;
    close: () => Promise<void>;
  },
  id: string,
): Promise<void> {
  f.waiting[0]?.();
  await vi.waitFor(() =>
    expect(f.queue.ticket(id)).toMatchObject({
      state: "started",
      scanId: expect.any(String) as unknown,
    }),
  );
  await vi.waitFor(() => expect(f.store.listScans({ limit: 100, offset: 0 })).toHaveLength(2));
  expect(f.store.listScans({ limit: 100, offset: 0 })).toHaveLength(2);
  expect(() => f.queue.cancel(id)).toThrow(expect.objectContaining({ code: "not-queued" }));
}

async function splitStep0002(
  foreign: import("@codescan/history").HistoryStore,
  f: {
    queue: import("../cache-warning/dto.js").UiScanQueue;
    start: (targetDir?: string) => Promise<import("./queue-dto.js").StartScanResult>;
    root: string;
    repo: string;
    store: ReturnType<typeof openHistory>;
    historyPath: string;
    manager: ReturnType<typeof import("../resume/run-manager.js").createUiRunManager>;
    managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
    closeStore: () => void;
    waiting: import("../lifecycle/mutable-array.js").MutableArray<() => void>;
    close: () => Promise<void>;
  },
): Promise<void> {
  try {
    await splitStep0006(foreign, f);
  } finally {
    foreign.close();
  }
}

function splitStep0003(): void {
  it("retains pending work on shutdown and never starts it when a foreign lease is released", async () => {
    const f = await setup();
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign-scan", "foreign-owner", 45_000);
      await f.start();
      await f.manager.shutdown();
      foreign.releaseRun("foreign-owner");
      expect(f.queue.snapshot().items).toHaveLength(1);
      expect(f.queue.snapshot().active).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 75));
      expect(f.store.listScans({ limit: 100, offset: 0 })).toHaveLength(0);
    } finally {
      foreign.close();
    }
  });
}

async function splitStep0004(): Promise<void> {
  const f = await setup();
  await f.start();
  const tickets = createMutableArray<string>();
  await forEachSequential(Array.from({ length: 20 }), async () => {
    tickets.push(ticketId(await f.start()));
  });
  await expect(f.start()).rejects.toMatchObject({ code: "queue-full" });
  const id = tickets[0];
  if (id === undefined) throw new Error("expected a pending ticket");
  f.queue.cancel(id);
  expect(f.queue.ticket(id)).toEqual({ state: "cancelled" });
  expect(() => f.queue.cancel(id)).toThrow(expect.objectContaining({ code: "not-queued" }));
  expect(f.queue.snapshot().items[0]?.position).toBe(1);
  expect(ticketId(await f.start())).toBeTypeOf("string");
  expect(f.store.listScans({ limit: 100, offset: 0 })).toHaveLength(1);
}

function splitStep0005(): void {
  it("cancels queued tickets, rejects repeat cancellation, and caps pending tickets at twenty", async () => {
    await splitStep0004();
  });
  it("waits for a foreign CLI lease, defers path preflight, and advances past a failed ticket", async () => {
    const f = await setup();
    const foreign = openHistory(f.historyPath);
    await splitStep0002(foreign, f);
  });
  splitStep0003();
}

async function splitStep0006(
  foreign: import("@codescan/history").HistoryStore,
  f: SplitType0001,
): Promise<void> {
  expect(foreign.acquireRun("foreign-scan", "foreign-owner", 45_000)).toBe("foreign-owner");
  const badId = ticketId(await f.start(join(f.root, "missing")));
  const goodId = ticketId(await f.start());
  expect(f.queue.ticket(goodId)).toEqual({ state: "queued", position: 2 });
  expect(f.store.listScans({ limit: 100, offset: 0 })).toHaveLength(0);
  foreign.releaseRun("foreign-owner");
  await vi.waitFor(() =>
    expect(f.queue.ticket(badId)).toMatchObject({
      state: "failed",
      error: {
        code: "preflight-failed",
        message: expect.any(String) as unknown,
      },
    }),
  );
  await vi.waitFor(() => expect(f.queue.ticket(goodId)).toMatchObject({ state: "started" }));
  await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
}

interface SplitType0001 {
  queue: import("../cache-warning/dto.js").UiScanQueue;
  start: (targetDir?: string) => Promise<import("./queue-dto.js").StartScanResult>;
  root: string;
  repo: string;
  store: ReturnType<typeof openHistory>;
  historyPath: string;
  manager: ReturnType<typeof import("../resume/run-manager.js").createUiRunManager>;
  managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
  closeStore: () => void;
  waiting: import("../lifecycle/mutable-array.js").MutableArray<() => void>;
  close: () => Promise<void>;
}
