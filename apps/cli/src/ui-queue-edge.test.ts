import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queueFixture } from "./test-utils/ui-queue-fixture.js";
import { UiApiError } from "./ui-api.js";
import type { StartScanResult } from "./ui-dto.js";

const fixtures: Awaited<ReturnType<typeof queueFixture>>[] = [];
const setup = async (options?: Parameters<typeof queueFixture>[0]) => {
  const fixture = await queueFixture(options);
  fixtures.push(fixture);
  return fixture;
};

const ticketId = (result: StartScanResult): string => {
  if (!("ticketId" in result)) throw new Error("expected a queued ticket");
  return result.ticketId;
};

const scanId = (result: StartScanResult): string => {
  if (!("id" in result)) throw new Error("expected a started scan");
  return result.id;
};

const gatedPreflight = () => {
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  return {
    entered: entered.promise,
    release: () => gate.resolve(),
    exec: async () => {
      entered.resolve();
      await gate.promise;
      return { ok: true } as const;
    },
  };
};

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.close();
});

describe("UI scan queue edge cases", { timeout: 30_000 }, () => {
  it("preserves FIFO when three submissions race for a free slot", async () => {
    const f = await setup();
    const request = {
      targetDir: f.repo,
      streams: ["oss"],
      ossTools: ["fio"] as const,
    };
    const [first, second, third] = await Promise.all([
      f.manager.queue.submit(request),
      f.manager.queue.submit(request),
      f.manager.queue.submit(request),
    ]);
    expect(scanId(first)).not.toHaveLength(0);
    const secondId = ticketId(second);
    const thirdId = ticketId(third);
    expect(
      f.manager.queue.snapshot().items.map((item) => item.ticketId),
    ).toEqual([secondId, thirdId]);
    await vi.waitFor(() => expect(f.waiting).toHaveLength(1), {
      timeout: 30_000,
    });
    f.waiting[0]?.();
    await vi.waitFor(() => expect(f.waiting).toHaveLength(2), {
      timeout: 30_000,
    });
    expect(f.manager.queue.ticket(secondId)).toMatchObject({
      state: "started",
    });
    expect(f.manager.queue.ticket(thirdId)).toEqual({
      state: "queued",
      position: 1,
    });
    f.waiting[1]?.();
    await vi.waitFor(() => expect(f.waiting).toHaveLength(3), {
      timeout: 30_000,
    });
    expect(f.manager.queue.ticket(thirdId)).toMatchObject({ state: "started" });
    expect(f.manager.queue.snapshot().items).toEqual([]);
  });

  it("rejects busy resume and add-stream requests without creating tickets", async () => {
    const f = await setup();
    const request = {
      targetDir: f.repo,
      streams: ["oss"],
      ossTools: ["fio"] as const,
    };
    const first = scanId(await f.manager.queue.submit(request));
    await expect(
      f.manager.queue.submit({ ...request, resumeFrom: first }),
    ).rejects.toMatchObject({ code: "scan-already-running" });
    await expect(
      f.manager.addStream(first, { detectorId: "oss", ossTools: ["gitleaks"] }),
    ).rejects.toMatchObject({ code: "scan-already-running" });
    expect(f.manager.queue.snapshot().items).toEqual([]);
  });

  it("publishes started only when its scan can be read from history", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign-scan", "foreign-owner", 45_000);
      const id = ticketId(
        await f.manager.queue.submit({
          targetDir: f.repo,
          streams: ["oss"],
          ossTools: ["fio"],
        }),
      );
      foreign.releaseRun("foreign-owner");
      await gate.entered;
      expect(f.manager.queue.ticket(id)).toEqual({
        state: "queued",
        position: 1,
      });
      expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
      gate.release();
      await vi.waitFor(() =>
        expect(f.manager.queue.ticket(id)).toMatchObject({ state: "started" }),
      );
      const status = f.manager.queue.ticket(id);
      if (status.state !== "started")
        throw new Error("expected a started ticket");
      expect(f.store.getScan(status.scanId)?.targetDir).toBe(f.repo);
    } finally {
      gate.release();
      foreign.close();
    }
  });

  it("cancelling a direct start during preflight stops it and rejects the sender", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const submitted = f.manager.queue.submit({
      targetDir: f.repo,
      streams: ["oss"],
      ossTools: ["fio"],
    });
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

  it("cancels a ticket during preflight without creating a scan", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign-scan", "foreign-owner", 45_000);
      const id = ticketId(
        await f.manager.queue.submit({
          targetDir: f.repo,
          streams: ["oss"],
          ossTools: ["fio"],
        }),
      );
      foreign.releaseRun("foreign-owner");
      await gate.entered;
      f.manager.queue.cancel(id);
      gate.release();
      await vi.waitFor(() => expect(f.store.currentRun()).toBeUndefined());
      expect(f.manager.queue.ticket(id)).toEqual({ state: "cancelled" });
      expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
      expect(f.waiting).toEqual([]);
    } finally {
      gate.release();
      foreign.close();
    }
  });

  it("shutdown aborts queued preflight and waits for the lease to be released", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign-scan", "foreign-owner", 45_000);
      await f.manager.queue.submit({
        targetDir: f.repo,
        streams: ["oss"],
        ossTools: ["fio"],
      });
      foreign.releaseRun("foreign-owner");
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

  it("rejects add-stream after shutdown without reopening a central lease", async () => {
    const f = await setup();
    const first = scanId(
      await f.manager.queue.submit({
        targetDir: f.repo,
        streams: ["oss"],
        ossTools: ["fio"],
      }),
    );
    await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
    f.waiting[0]?.();
    await vi.waitFor(() => expect(f.store.currentRun()).toBeUndefined());
    await f.manager.shutdown();
    await expect(
      f.manager.addStream(first, { detectorId: "oss", ossTools: ["gitleaks"] }),
    ).rejects.toMatchObject({ code: "run-manager-unavailable" });
    expect(f.store.currentRun()).toBeUndefined();
    expect(f.store.scanRuns(first)).toHaveLength(1);
  });
});
