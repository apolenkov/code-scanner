import { spawn } from "node:child_process";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queueFixture } from "./test-utils/ui-queue-fixture.js";
import { UiApiError } from "./ui-api.js";
import { createUiRunManager } from "./ui-run-manager.js";
import { UiPersistentScanQueue } from "./ui-scan-queue.js";

const CHILD_STDERR_LIMIT = 2048;
const fixtures: Awaited<ReturnType<typeof queueFixture>>[] = [];
const extra: ReturnType<typeof createUiRunManager>[] = [];
const stores: ReturnType<typeof openHistory>[] = [];
const setup = async (options?: Parameters<typeof queueFixture>[0]) => {
  const f = await queueFixture(options);
  fixtures.push(f);
  return f;
};
const requestFor = (repo: string) => ({
  targetDir: repo,
  streams: ["oss"],
  ossTools: ["fio"] as const,
});
const queuedId = (
  result: Awaited<
    ReturnType<ReturnType<typeof createUiRunManager>["queue"]["submit"]>
  >,
) => {
  if (!("ticketId" in result)) throw new Error("expected pending ticket");
  return result.ticketId;
};
const reopen = (f: Awaited<ReturnType<typeof setup>>) => {
  const store = openHistory(f.historyPath);
  stores.push(store);
  const manager = createUiRunManager({ ...f.managerOptions, store });
  extra.push(manager);
  return { store, manager };
};
afterEach(async () => {
  for (const f of fixtures) for (const finish of f.waiting) finish();
  for (const manager of extra.splice(0)) await manager.shutdown();
  for (const store of stores.splice(0)) store.close();
  for (const f of fixtures.splice(0)) await f.close();
});

describe("persistent UI queue", { timeout: 30_000 }, () => {
  it.each(["cancelled", "deadline-past"] as const)(
    "reports durable %s when the initial start loses its claim",
    async (terminal) => {
      const f = await setup();
      await f.manager.shutdown();
      const queue = new UiPersistentScanQueue({
        store: f.store,
        now: Date.now,
        staleMs: 45_000,
        pollIntervalMs: 25,
        start: (_request, hooks) => {
          if (hooks === undefined) throw new Error("expected queue context");
          if (terminal === "cancelled")
            f.store.scanQueue.cancel(hooks.ticketId, 45_000);
          else
            f.store.scanQueue.recover(hooks.ticketId, 45_000, "deadline-past");
          return Promise.reject(
            new UiApiError("scan-already-running", "claim was lost"),
          );
        },
      });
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

  it("grants one claim when two real processes contend for the same pending ticket", async () => {
    const f = await setup();
    const foreign = openHistory(f.historyPath);
    let id: string;
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      await f.manager.shutdown();
      foreign.releaseRun("owner");
    } finally {
      foreign.close();
    }
    const claim = (owner: string) =>
      new Promise<boolean>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            "--import",
            "tsx",
            "--conditions=source",
            "--input-type=module",
            "-e",
            "import {openHistory} from '@codescan/history'; const s=openHistory(process.argv[1]); const claimed=s.scanQueue.acquire(process.argv[2],process.argv[2],process.argv[3],45000); s.close(); process.stdout.write(JSON.stringify(claimed !== undefined));",
            f.historyPath,
            id,
            owner,
          ],
          {
            env: {
              PATH: process.env.PATH,
              HOME: process.env.HOME,
              TMPDIR: f.root,
            },
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let output = "";
        let errors = "";
        const timeout = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error("claim process timeout"));
        }, 10_000);
        child.stdout.on("data", (chunk: Buffer) => {
          output += chunk.toString();
        });
        // Bounded stderr: a child failure must carry its own error.
        child.stderr.on("data", (chunk: Buffer) => {
          errors = (errors + chunk.toString()).slice(0, CHILD_STDERR_LIMIT);
        });
        child.on("error", (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        child.on("close", (code) => {
          clearTimeout(timeout);
          if (code !== 0)
            reject(
              new Error(
                `claim process failed (exit ${String(code)}): ${errors}`,
              ),
            );
          else resolve(output === "true");
        });
      });
    const results = await Promise.all([claim("worker-a"), claim("worker-b")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
  });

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
      await vi.waitFor(() =>
        expect(restored.manager.queue.ticket(ids[0] ?? "")).toMatchObject({
          state: "started",
        }),
      );
      await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
      f.waiting[0]?.();
      await vi.waitFor(() =>
        expect(restored.manager.queue.ticket(ids[1] ?? "")).toMatchObject({
          state: "started",
        }),
      );
      expect(restored.store.listScans({ limit: 10, offset: 0 })).toHaveLength(
        2,
      );
    } finally {
      foreign.close();
    }
  });

  it("shares terminal tickets and starts each ticket only once across two managers", async () => {
    const f = await setup();
    const other = reopen(f);
    const foreign = openHistory(f.historyPath);
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      expect(other.manager.queue.snapshot().items[0]?.ticketId).toBe(id);
      foreign.releaseRun("owner");
      await vi.waitFor(() =>
        expect(f.manager.queue.ticket(id)).toMatchObject({ state: "started" }),
      );
      expect(other.manager.queue.ticket(id)).toEqual(
        f.manager.queue.ticket(id),
      );
      expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
      await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
      f.waiting[0]?.();
      await vi.waitFor(() => expect(f.store.currentRun()).toBeUndefined());
      await new Promise((resolve) => setTimeout(resolve, 75));
      expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
    } finally {
      foreign.close();
    }
  });

  it("lets a foreign cancel during preflight prevent scan creation", async () => {
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const f = await setup({
      preflightDeps: {
        exec: async () => {
          entered.resolve();
          await gate.promise;
          return { ok: true };
        },
      },
    });
    const foreign = openHistory(f.historyPath);
    const other = reopen(f);
    try {
      foreign.acquireRun("foreign", "owner", 45_000);
      const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      foreign.releaseRun("owner");
      await entered.promise;
      other.manager.queue.cancel(id);
      gate.resolve();
      await vi.waitFor(() => expect(f.store.currentRun()).toBeUndefined());
      expect(f.manager.queue.ticket(id)).toEqual({ state: "cancelled" });
      expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
    } finally {
      gate.resolve();
      foreign.close();
    }
  });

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
      const missing = queuedId(
        await f.manager.queue.submit(requestFor(join(f.root, "missing"))),
      );
      const valid = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
      await f.manager.shutdown();
      const restored = reopen(f);
      expect(restored.manager.queue.ticket(expired)).toMatchObject({
        state: "failed",
        error: { code: "deadline-past" },
      });
      foreign.releaseRun("owner");
      await vi.waitFor(() =>
        expect(restored.manager.queue.ticket(missing)).toMatchObject({
          state: "failed",
          error: { code: "preflight-failed" },
        }),
      );
      await vi.waitFor(() =>
        expect(restored.manager.queue.ticket(valid)).toMatchObject({
          state: "started",
        }),
      );
    } finally {
      foreign.close();
    }
  });
});
