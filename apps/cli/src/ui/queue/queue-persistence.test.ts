import {
  type ChildProcessByStdio,
  spawn,
  type SpawnOptionsWithStdioTuple,
  type StdioNull,
  type StdioPipe,
} from "node:child_process";
import { join } from "node:path";
import type { Readable } from "node:stream";

import { type HistoryStore, openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell, updateCell } from "../../scan-command/state-cell.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { type QueueFixture, queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { UiApiError } from "../add-stream/api.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../resume/run-manager.js";
import { createUiPersistentScanQueue } from "../scan-deps/scan-queue.js";
import type { QueueDeps } from "../scan-deps/scan-queue-types.js";

const CHILD_STDERR_LIMIT = 2048;
const fixtures = createMutableArray<QueueFixture>();
const extra = createMutableArray<ReturnType<typeof createUiRunManager>>();
const stores = createMutableArray<ReturnType<typeof openHistory>>();
const setup = async (options?: Parameters<typeof queueFixture>[0]): Promise<QueueFixture> => {
  const f = await queueFixture(options);
  fixtures.push(f);
  return f;
};
const requestFor = (repo: string): StartScanRequest => ({
  targetDir: repo,
  streams: ["oss"],
  ossTools: ["fio"],
});
const queuedId = (
  result: Awaited<ReturnType<ReturnType<typeof createUiRunManager>["queue"]["submit"]>>,
): string => {
  if (!("ticketId" in result)) throw new Error("expected pending ticket");
  return result.ticketId;
};
interface RestoredQueue {
  readonly store: HistoryStore;
  readonly manager: ReturnType<typeof createUiRunManager>;
}
const reopen = (f: QueueFixture): RestoredQueue => {
  const store = openHistory(f.historyPath);
  stores.push(store);
  const manager = createUiRunManager({ ...f.managerOptions, store });
  extra.push(manager);
  return { store, manager };
};
afterEach(async () => {
  fixtures.forEach((f) => {
    f.waiting.forEach((finish) => {
      finish();
    });
  });
  await forEachSequential(extra.splice(0), async (manager) => {
    await manager.shutdown();
  });
  stores.splice(0).forEach((store) => {
    store.close();
  });
  await forEachSequential(fixtures.splice(0), async (f) => {
    await f.close();
  });
});

describe("persistent UI queue lost claim", { timeout: 30_000 }, () => {
  it.each(["cancelled", "deadline-past"] as const)(
    "reports durable %s when the initial start loses its claim",
    async (terminal) => {
      const f = await setup();
      await f.manager.shutdown();
      const queue = createUiPersistentScanQueue(losingStartQueueDeps(f, terminal));
      try {
        await expect(queue.submit(requestFor(f.repo))).rejects.toMatchObject({
          code: terminal === "cancelled" ? "not-queued" : "deadline-past",
        });
        expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
      } finally {
        queue.shutdown();
      }
    },
  );
});

describe("persistent UI queue claim contention", { timeout: 30_000 }, () => {
  it("grants one claim when two real processes contend for the same pending ticket", async () => {
    const f = await setup();
    const id = await enqueueTicketThenShutdown(f);
    const results = await Promise.all([
      runClaimProcess(f, id, "worker-a"),
      runClaimProcess(f, id, "worker-b"),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
  });
});

describe("persistent UI queue restoration", { timeout: 30_000 }, () => {
  it("restores identity and order after closing the database, and pumps without another submit", async () => {
    const f = await setup();
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      const ids = [
        queuedId(await f.manager.queue.submit(requestFor(f.repo))),
        queuedId(await f.manager.queue.submit(requestFor(f.repo))),
      ];
      const before = f.manager.queue.snapshot().items;
      await f.manager.shutdown();
      f.closeStore();
      const restored = reopen(f);
      expect(restored.manager.queue.snapshot().items).toEqual(before);
      foreign.releaseRun("owner");
      await expectRestoredTicketsStart(f, restored, ids);
    } finally {
      foreign.close();
    }
  });
});

describe("persistent UI queue cross-manager sharing", { timeout: 30_000 }, () => {
  it("shares terminal tickets and starts each ticket only once across two managers", async () => {
    const f = await setup();
    const other = reopen(f);
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      expect(other.manager.queue.snapshot().items[0]?.ticketId).toBe(id);
      foreign.releaseRun("owner");
      await vi.waitFor(() => {
        expect(f.manager.queue.ticket(id)).toMatchObject({ state: "started" });
      });
      expect(other.manager.queue.ticket(id)).toEqual(f.manager.queue.ticket(id));
      expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
      await vi.waitFor(() => {
        expect(f.waiting).toHaveLength(1);
      });
      f.waiting[0]?.();
      await vi.waitFor(() => {
        expect(f.store.currentRun()).toBeUndefined();
      });
      await new Promise((resolve) => setTimeout(resolve, 75));
      expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
    } finally {
      foreign.close();
    }
  });
});

describe("persistent UI queue foreign cancellation", { timeout: 30_000 }, () => {
  it("lets a foreign cancel during preflight prevent scan creation", async () => {
    const preflight = gatedPreflight();
    const f = await setup({ preflightDeps: preflight.deps });
    const foreign = openHistory(f.historyPath);
    const other = reopen(f);
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      foreign.releaseRun("owner");
      await preflight.entered;
      other.manager.queue.cancel(id);
      preflight.release();
      await vi.waitFor(() => {
        expect(f.store.currentRun()).toBeUndefined();
      });
      expect(f.manager.queue.ticket(id)).toEqual({ state: "cancelled" });
      expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
    } finally {
      preflight.release();
      foreign.close();
    }
  });
});

describe("persistent UI queue failure isolation", { timeout: 30_000 }, () => {
  it("fails expired and missing targets safely and keeps following tickets", async () => {
    const f = await setup();
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      const expired = queuedId(
        await f.manager.queue.submit({
          ...requestFor(f.repo),
          deadlineAt: new Date(Date.now() - 1).toISOString(),
        }),
      );
      const missing = queuedId(await f.manager.queue.submit(requestFor(join(f.root, "missing"))));
      const valid = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      await f.manager.shutdown();
      const restored = reopen(f);
      expectExpiredTicketFailed(restored, expired);
      foreign.releaseRun("owner");
      await expectMissingFailedAndValidStarts(restored, missing, valid);
    } finally {
      foreign.close();
    }
  });
});

const gatedPreflight = () => {
  const entered = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  return {
    entered: entered.promise,
    release: () => {
      gate.resolve(undefined);
    },
    deps: {
      exec: async () => {
        entered.resolve(undefined);
        await gate.promise;
        return { ok: true } as const;
      },
    },
  };
};

const losingStartQueueDeps = (
  f: QueueFixture,
  terminal: "cancelled" | "deadline-past",
): Pick<QueueDeps, "store" | "now" | "staleMs" | "pollIntervalMs" | "start"> => ({
  store: f.store,
  now: Date.now,
  staleMs: 45_000,
  pollIntervalMs: 25,
  start: (_request, hooks) => {
    if (hooks === undefined) throw new Error("expected queue context");
    if (terminal === "cancelled") f.store.scanQueue.cancel(hooks.ticketId, 45_000);
    else f.store.scanQueue.recover(hooks.ticketId, 45_000, "deadline-past");
    return Promise.reject(new UiApiError("scan-already-running", "claim was lost"));
  },
});

const enqueueTicketThenShutdown = async (f: QueueFixture): Promise<string> => {
  const foreign = openHistory(f.historyPath);
  try {
    foreign.acquireRun("foreign", "owner", 45_000);
    const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
    await f.manager.shutdown();
    foreign.releaseRun("owner");
    return id;
  } finally {
    foreign.close();
  }
};

type ClaimSpawnOptions = Pick<
  SpawnOptionsWithStdioTuple<StdioNull, StdioPipe, StdioPipe>,
  "env" | "stdio"
>;

const claimSpawnOptions = (f: QueueFixture): ClaimSpawnOptions => ({
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: f.root,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

const claimArguments = (f: QueueFixture, id: string, owner: string): readonly string[] => [
  "--import",
  "tsx",
  "--conditions=source",
  "--input-type=module",
  "-e",
  "import {openHistory} from '@codescan/history'; const s=openHistory(process.argv[1]); const claimed=s.scanQueue.acquire(process.argv[2],process.argv[2],process.argv[3],45000); s.close(); process.stdout.write(JSON.stringify(claimed !== undefined));",
  f.historyPath,
  id,
  owner,
];

interface ClaimProcessContext {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  readonly resolve: (value: boolean) => void;
  readonly reject: (reason?: unknown) => void;
}

const observeClaimProcess = ({ child, resolve, reject }: ClaimProcessContext): void => {
  const output = createStateCell("");
  const errors = createStateCell("");
  const timeout = setTimeout(() => {
    child.kill("SIGKILL");
    reject(new Error("claim process timeout"));
  }, 10_000);
  child.stdout.on("data", (chunk: Buffer) => {
    updateCell(output, (currentValue) => currentValue + chunk.toString());
  });
  child.stderr.on("data", (chunk: Buffer) => {
    setCell(errors, (errors.get() + chunk.toString()).slice(0, CHILD_STDERR_LIMIT));
  });
  child.on("error", (error) => {
    clearTimeout(timeout);
    reject(error);
  });
  child.on("close", (code) => {
    clearTimeout(timeout);
    if (code !== 0)
      reject(new Error(`claim process failed (exit ${String(code)}): ${errors.get()}`));
    else resolve(output.get() === "true");
  });
};

const runClaimProcess = (f: QueueFixture, id: string, owner: string): Promise<boolean> =>
  new Promise<boolean>((resolve, reject) => {
    const child = spawn(process.execPath, [...claimArguments(f, id, owner)], claimSpawnOptions(f));
    observeClaimProcess({ child, resolve, reject });
  });

const expectRestoredTicketsStart = async (
  f: QueueFixture,
  restored: RestoredQueue,
  ids: readonly string[],
): Promise<void> => {
  await vi.waitFor(() => {
    expect(restored.manager.queue.ticket(ids[0] ?? "")).toMatchObject({
      state: "started",
    });
  });
  await vi.waitFor(() => {
    expect(f.waiting).toHaveLength(1);
  });
  f.waiting[0]?.();
  await vi.waitFor(() => {
    expect(restored.manager.queue.ticket(ids[1] ?? "")).toMatchObject({
      state: "started",
    });
  });
  expect(restored.store.listScans({ limit: 10, offset: 0 })).toHaveLength(2);
};

const expectExpiredTicketFailed = (restored: RestoredQueue, expired: string): void => {
  expect(restored.manager.queue.ticket(expired)).toMatchObject({
    state: "failed",
    error: { code: "deadline-past" },
  });
};

const expectMissingFailedAndValidStarts = async (
  restored: RestoredQueue,
  missing: string,
  valid: string,
): Promise<void> => {
  await vi.waitFor(() => {
    expect(restored.manager.queue.ticket(missing)).toMatchObject({
      state: "failed",
      error: { code: "preflight-failed" },
    });
  });
  await vi.waitFor(() => {
    expect(restored.manager.queue.ticket(valid)).toMatchObject({
      state: "started",
    });
  });
};
