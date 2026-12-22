import { type HistoryStore, openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { type QueueFixture, queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { UiApiError } from "../add-stream/api.js";
import type { StartScanRequest } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import type { StartScanResult } from "./queue-dto.js";

const fixtures = createMutableArray<QueueFixture>();
const setup = async (options?: Parameters<typeof queueFixture>[0]): Promise<QueueFixture> => {
  const fixture = await queueFixture(options);
  fixtures.push(fixture);
  return fixture;
};

const requestFor = (f: QueueFixture): StartScanRequest => ({
  targetDir: f.repo,
  streams: ["oss"],
  ossTools: ["fio"],
});

const ticketId = (result: StartScanResult): string => {
  if (!("ticketId" in result)) throw new Error("expected a queued ticket");
  return result.ticketId;
};

const scanId = (result: StartScanResult): string => {
  if (!("id" in result)) throw new Error("expected a started scan");
  return result.id;
};

const gatedPreflight = () => {
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  return {
    entered: entered.promise,
    release: () => {
      gate.resolve(undefined);
    },
    exec: async () => {
      entered.resolve(undefined);
      await gate.promise;
      return { ok: true } as const;
    },
  };
};

afterEach(async () => {
  await forEachSequential(fixtures.splice(0), async (fixture) => {
    await fixture.close();
  });
});

describe("UI scan queue FIFO race", { timeout: 30_000 }, () => {
  it("preserves FIFO when three submissions race for a free slot", async () => {
    const f = await setup();
    const request = requestFor(f);
    const [first, second, third] = await Promise.all([
      f.manager.queue.submit(request),
      f.manager.queue.submit(request),
      f.manager.queue.submit(request),
    ]);
    expect(scanId(first)).not.toHaveLength(0);
    const secondId = ticketId(second);
    const thirdId = ticketId(third);
    expect(f.manager.queue.snapshot().items.map((item) => item.ticketId)).toEqual([
      secondId,
      thirdId,
    ]);
    await vi.waitFor(
      () => {
        expect(f.waiting).toHaveLength(1);
      },
      { timeout: 30_000 },
    );
    f.waiting[0]?.();
    await expectRaceAdvancesInOrder(f, secondId, thirdId);
  });
});

describe("UI scan queue busy-request guards", { timeout: 30_000 }, () => {
  it("rejects busy resume and add-stream requests without creating tickets", async () => {
    const f = await setup();
    const request = requestFor(f);
    const first = scanId(await f.manager.queue.submit(request));
    await expect(f.manager.queue.submit({ ...request, resumeFrom: first })).rejects.toMatchObject({
      code: "scan-already-running",
    });
    await expect(
      f.manager.addStream(first, { detectorId: "oss", ossTools: ["gitleaks"] }),
    ).rejects.toMatchObject({ code: "scan-already-running" });
    expect(f.manager.queue.snapshot().items).toEqual([]);
  });
});

describe("UI scan queue preflight publication", { timeout: 30_000 }, () => {
  it("publishes started only when its scan can be read from history", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    try {
      const id = await submitUnderForeignLease(f, foreign);
      await gate.entered;
      expect(f.manager.queue.ticket(id)).toEqual({
        state: "queued",
        position: 1,
      });
      expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
      gate.release();
      await expectScanPublished(f, id);
    } finally {
      gate.release();
      foreign.close();
    }
  });
});

describe("UI scan queue preflight cancellation", { timeout: 30_000 }, () => {
  it("cancelling a direct start during preflight stops it and rejects the sender", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const submitted = f.manager.queue.submit(requestFor(f));
    const settled = submitted.then(
      () => "started",
      (error: unknown) => (error instanceof UiApiError ? error.code : "other"),
    );
    await gate.entered;
    const [item] = f.manager.queue.snapshot().items;
    if (item === undefined) throw new Error("expected a pending ticket");
    f.manager.queue.cancel(item.ticketId);
    gate.release();
    expect(await settled).not.toBe("started");
    expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
  });
});

describe("UI scan queue queued-ticket cancellation", { timeout: 30_000 }, () => {
  it("cancels a ticket during preflight without creating a scan", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    try {
      const id = await submitUnderForeignLease(f, foreign);
      await gate.entered;
      f.manager.queue.cancel(id);
      gate.release();
      await vi.waitFor(() => {
        expect(f.store.currentRun()).toBeUndefined();
      });
      expect(f.manager.queue.ticket(id)).toEqual({ state: "cancelled" });
      expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
      expect(f.waiting).toEqual([]);
    } finally {
      gate.release();
      foreign.close();
    }
  });
});

describe("UI scan queue shutdown", { timeout: 30_000 }, () => {
  it("shutdown aborts queued preflight and waits for the lease to be released", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    try {
      await submitUnderForeignLease(f, foreign);
      await gate.entered;
      const shutdown = f.manager.shutdown();
      expect(f.manager.queue.snapshot().items).toHaveLength(1);
      gate.release();
      await shutdown;
      expect(f.store.currentRun()).toBeUndefined();
      expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
      expect(f.waiting).toEqual([]);
    } finally {
      gate.release();
      foreign.close();
    }
  });
});

describe("UI scan queue post-shutdown add-stream", { timeout: 30_000 }, () => {
  it("rejects add-stream after shutdown without reopening a central lease", async () => {
    const f = await setup();
    const first = scanId(await f.manager.queue.submit(requestFor(f)));
    await vi.waitFor(() => {
      expect(f.waiting).toHaveLength(1);
    });
    f.waiting[0]?.();
    await vi.waitFor(() => {
      expect(f.store.currentRun()).toBeUndefined();
    });
    await f.manager.shutdown();
    await expect(
      f.manager.addStream(first, { detectorId: "oss", ossTools: ["gitleaks"] }),
    ).rejects.toMatchObject({ code: "run-manager-unavailable" });
    expect(f.store.currentRun()).toBeUndefined();
    expect(f.store.scanRuns(first)).toHaveLength(1);
  });
});

const expectRaceAdvancesInOrder = async (
  f: QueueFixture,
  secondId: string,
  thirdId: string,
): Promise<void> => {
  await vi.waitFor(
    () => {
      expect(f.waiting).toHaveLength(2);
    },
    { timeout: 30_000 },
  );
  expect(f.manager.queue.ticket(secondId)).toMatchObject({
    state: "started",
  });
  expect(f.manager.queue.ticket(thirdId)).toEqual({
    state: "queued",
    position: 1,
  });
  f.waiting[1]?.();
  await vi.waitFor(
    () => {
      expect(f.waiting).toHaveLength(3);
    },
    { timeout: 30_000 },
  );
  expect(f.manager.queue.ticket(thirdId)).toMatchObject({ state: "started" });
  expect(f.manager.queue.snapshot().items).toEqual([]);
};

const submitUnderForeignLease = async (f: QueueFixture, foreign: HistoryStore): Promise<string> => {
  foreign.acquireRun("foreign-scan", "foreign-owner", 45_000);
  const id = ticketId(await f.manager.queue.submit(requestFor(f)));
  foreign.releaseRun("foreign-owner");
  return id;
};

const expectScanPublished = async (f: QueueFixture, id: string): Promise<void> => {
  await vi.waitFor(() => {
    expect(f.manager.queue.ticket(id)).toMatchObject({ state: "started" });
  });
  const status = f.manager.queue.ticket(id);
  if (status.state !== "started") throw new Error("expected a started ticket");
  expect(f.store.getScan(status.scanId)?.targetDir).toBe(f.repo);
};
