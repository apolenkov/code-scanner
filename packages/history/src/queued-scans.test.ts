import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { migrateHistorySchema } from "./history-schema.js";
import type { OpenScanInput } from "./history-types.js";
import { openHistory } from "./open-history.js";

const roots: string[] = [];
const stores: ReturnType<typeof openHistory>[] = [];
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "codescan-queue-db-"));
  roots.push(root);
  const path = join(root, "history.db");
  const clock = { value: 100_000 };
  const open = () => {
    const store = openHistory(path, { now: () => clock.value });
    stores.push(store);
    return store;
  };
  return { root, path, clock, open };
};
const request = {
  targetDir: "/synthetic/repo",
  streams: ["oss"],
  ossTools: ["fio"] as const,
};
const enqueue = (store: ReturnType<typeof openHistory>, id = "ticket-1") =>
  store.scanQueue.enqueue({ ticketId: id, enqueuedAt: 100_000, request });
const scanInput = (id: string): OpenScanInput => ({
  id,
  targetDir: request.targetDir,
  startedAt: 100_000,
  streams: ["oss"],
  configHash: "synthetic",
  reveal: false,
  total: 0,
  request: {
    v: 1,
    streams: ["oss"],
    maxFileBytes: 1000,
    detectors: ["oss@test"],
    inputHashes: {
      roster: "synthetic",
      internalDomains: "synthetic",
      customSpecs: "synthetic",
    },
  },
});
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("persistent scan queue", () => {
  it("upgrades v10 without losing rows and pins queue storage permissions", () => {
    const f = fixture();
    const old = new DatabaseSync(f.path);
    migrateHistorySchema(old, 10);
    old.exec(
      "INSERT INTO scans (id,target_dir,started_at,status,streams_json,config_hash,reveal,progress_total) VALUES ('old','/synthetic/repo',1,'completed','[\"oss\"]','safe',0,0)",
    );
    old.close();
    const store = f.open();
    expect(store.schemaVersion()).toBe(12);
    expect(store.getScan("old")?.status).toBe("completed");
    enqueue(store);
    expect(statSync(f.root).mode & 0o777).toBe(0o700);
    expect(statSync(f.path).mode & 0o777).toBe(0o600);
    expect(
      f
        .open()
        .scanQueue.pending()
        .map((row) => row.ticketId),
    ).toEqual(["ticket-1"]);
  });

  it("rolls back v11 DDL and the schema stamp when migration fails", () => {
    const f = fixture();
    const db = new DatabaseSync(f.path);
    migrateHistorySchema(db, 10);
    const flaky = new Proxy(db, {
      get: (target, property) => {
        if (property === "exec")
          return (sql: string) => {
            target.exec(sql);
            if (sql === "PRAGMA user_version = 11")
              throw new Error("synthetic-migration-failure");
          };
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      },
    });
    try {
      expect(() => migrateHistorySchema(flaky)).toThrow(
        "synthetic-migration-failure",
      );
      expect(db.prepare("PRAGMA user_version").get()?.user_version).toBe(10);
      expect(
        db
          .prepare("SELECT name FROM sqlite_master WHERE name = 'queued_scans'")
          .get(),
      ).toBeUndefined();
      expect(db.prepare("SELECT COUNT(*) AS n FROM scans").get()?.n).toBe(0);
    } finally {
      db.close();
    }
  });

  it("persists only allowed parameters and rejects URL targets or invalid stream identifiers", () => {
    const f = fixture();
    const store = f.open();
    store.scanQueue.enqueue({
      ticketId: "safe",
      enqueuedAt: 1,
      request: {
        ...request,
        token: "synthetic-token",
        env: { KEY: "synthetic-value" },
        url: "https://user:synthetic@example.invalid",
      },
    });
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      const raw = db
        .prepare("SELECT request_json FROM queued_scans")
        .get()?.request_json;
      expect(JSON.parse(String(raw))).toEqual({ v: 1, ...request });
      expect(String(raw)).not.toMatch(
        /synthetic-token|synthetic-value|example.invalid/,
      );
    } finally {
      db.close();
    }
    for (const bad of [
      { ...request, targetDir: "https://user:synthetic@example.invalid" },
      { ...request, streams: ["token=synthetic"] },
    ])
      expect(() =>
        store.scanQueue.enqueue({
          ticketId: "bad",
          enqueuedAt: 1,
          request: bad,
        }),
      ).toThrow("queue-request-invalid");
    expect(store.scanQueue.pending()).toHaveLength(1);
  });

  it("preserves FIFO at equal timestamps and caps the shared queue at twenty", () => {
    const f = fixture();
    const a = f.open();
    const b = f.open();
    for (let i = 0; i < 20; i++)
      enqueue(i % 2 === 0 ? a : b, `ticket-${String(i)}`);
    expect(() => enqueue(b, "overflow")).toThrow("queue-full");
    expect(b.scanQueue.pending().map((row) => row.ticketId)).toEqual(
      Array.from({ length: 20 }, (_, i) => `ticket-${String(i)}`),
    );
    expect(b.scanQueue.cancel("ticket-0", 45_000)).toBe(true);
    expect(a.scanQueue.get("ticket-0")?.state).toBe("cancelled");
    expect(a.scanQueue.get("ticket-0")?.request).toBeUndefined();
    expect(a.scanQueue.cancel("ticket-0", 45_000)).toBe(false);
    enqueue(a, "replacement");
  });

  it("claims only the FIFO head and recovers a stale owner with the same scan identity", () => {
    const f = fixture();
    const a = f.open();
    const b = f.open();
    enqueue(a);
    enqueue(a, "ticket-2");
    expect(
      b.scanQueue.acquire("ticket-2", "ticket-2", "b", 45_000),
    ).toBeUndefined();
    expect(a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000)).toBe("a");
    expect(
      b.scanQueue.acquire("ticket-1", "ticket-1", "b", 45_000),
    ).toBeUndefined();
    expect(b.scanQueue.recover("ticket-1", 45_000, "deadline-past")).toBe(
      false,
    );
    f.clock.value += 45_001;
    expect(b.scanQueue.acquire("ticket-1", "ticket-1", "b", 45_000)).toBe("b");
    expect(a.scanQueue.fail("ticket-1", "preflight-failed", 45_000, "a")).toBe(
      false,
    );
    expect(b.scanQueue.fail("ticket-1", "preflight-failed", 45_000, "b")).toBe(
      true,
    );
    expect(a.scanQueue.get("ticket-1")?.state).toBe("failed");
  });

  it("turns corrupt persisted input into a safe failed receipt and continues the queue", () => {
    const f = fixture();
    const store = f.open();
    enqueue(store);
    enqueue(store, "next");
    const db = new DatabaseSync(f.path);
    db.prepare(
      "UPDATE queued_scans SET request_json = ? WHERE ticket_id = ?",
    ).run("{synthetic-secret", "ticket-1");
    db.close();
    expect(store.scanQueue.recover("ticket-1", 45_000)).toBe(true);
    expect(store.scanQueue.get("ticket-1")).toMatchObject({
      state: "failed",
      errorCode: "queue-request-invalid",
      request: undefined,
    });
    expect(store.scanQueue.pending().map((row) => row.ticketId)).toEqual([
      "next",
    ]);
  });

  it("commits scan creation and started together, and cancellation prevents creation", () => {
    const f = fixture();
    const a = f.open();
    const b = f.open();
    enqueue(a);
    a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000);
    expect(b.scanQueue.cancel("ticket-1", 45_000)).toBe(true);
    expect(a.pulseRun("a").stopRequested).toBe(true);
    expect(() => a.openScan(scanInput("ticket-1"), "a")).toThrow(
      "ownership lost",
    );
    expect(a.getScan("ticket-1")).toBeUndefined();
    a.releaseRun("a");
    enqueue(a, "next");
    a.scanQueue.acquire("next", "next", "a2", 45_000);
    a.openScan(scanInput("next"), "a2");
    expect(b.scanQueue.get("next")).toMatchObject({
      state: "started",
      scanId: "next",
      request: undefined,
    });
    expect(b.scanQueue.cancel("next", 45_000)).toBe(false);
    expect(a.scanQueue.fail("next", "preflight-failed", 45_000, "a2")).toBe(
      false,
    );
    a.finishScan("next", "failed", undefined, 100_001, { owner: "a2" });
    expect(b.scanQueue.get("next")?.state).toBe("started");
    expect(b.getScan("next")?.status).toBe("failed");
  });

  it("recovers an existing scan ahead of expiry and never reclaims it", () => {
    const f = fixture();
    const a = f.open();
    enqueue(a);
    a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000);
    a.openScan(scanInput("ticket-1"), "a");
    const db = new DatabaseSync(f.path);
    db.prepare(
      "UPDATE queued_scans SET state = 'queued', request_json = ? WHERE ticket_id = ?",
    ).run(
      JSON.stringify({
        v: 1,
        ...request,
        deadlineAt: new Date(1).toISOString(),
      }),
      "ticket-1",
    );
    db.close();
    f.clock.value += 45_001;
    expect(a.scanQueue.recover("ticket-1", 45_000, "preflight-failed")).toBe(
      true,
    );
    expect(a.scanQueue.get("ticket-1")).toMatchObject({
      state: "started",
      scanId: "ticket-1",
      request: undefined,
    });
    expect(
      a.scanQueue.acquire("ticket-1", "ticket-1", "b", 45_000),
    ).toBeUndefined();
    expect(a.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
  });

  it("prunes only old terminal receipts at the existing hundred-ticket bound", () => {
    const f = fixture();
    const store = f.open();
    enqueue(store, "pending");
    for (let i = 0; i < 105; i++) {
      const id = `cancel-${String(i)}`;
      enqueue(store, id);
      store.scanQueue.cancel(id, 45_000);
    }
    expect(store.scanQueue.get("cancel-0")).toBeUndefined();
    expect(store.scanQueue.get("cancel-104")?.state).toBe("cancelled");
    expect(store.scanQueue.get("pending")?.state).toBe("queued");
  });

  it.each([0, 45_001])(
    "keeps a cancelled claim fenced during receipt churn after %s ms without a steal",
    (elapsed) => {
      const f = fixture();
      const a = f.open();
      const b = f.open();
      enqueue(a, "old-receipt");
      b.scanQueue.cancel("old-receipt", 45_000);
      enqueue(a);
      expect(a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000)).toBe(
        "a",
      );
      expect(b.scanQueue.cancel("ticket-1", 45_000)).toBe(true);
      f.clock.value += elapsed;
      for (let i = 0; i < 105; i++) {
        const id = `churn-${String(i)}`;
        enqueue(b, id);
        b.scanQueue.cancel(id, 45_000);
      }
      expect(() => a.openScan(scanInput("ticket-1"), "a")).toThrow(
        "ownership lost",
      );
      expect(a.getScan("ticket-1")).toBeUndefined();
      expect(a.scanRuns("ticket-1")).toHaveLength(0);
      expect(b.scanQueue.get("ticket-1")?.state).toBe("cancelled");
      expect(b.scanQueue.get("old-receipt")).toBeUndefined();
      const db = new DatabaseSync(f.path, { readOnly: true });
      try {
        expect(
          db.prepare("SELECT COUNT(*) AS n FROM queued_scans").get()?.n,
        ).toBe(100);
      } finally {
        db.close();
      }
      a.releaseRun("a");
      enqueue(b, "after-release");
      expect(b.scanQueue.get("ticket-1")).toBeUndefined();
    },
  );

  it("retains only a validated warning through resume and fences stale diagnostic writes", () => {
    const f = fixture();
    const a = f.open();
    a.acquireRun("scan", "owner", 45_000);
    a.openScan(scanInput("scan"), "owner");
    expect(a.recordCachePermissionsWarning("scan", "owner")).toBe(true);
    a.finishScan(
      "scan",
      "completed",
      { durationMs: 123, counts: { files: 10 } },
      100_001,
      { owner: "owner" },
    );
    a.resumeScan("scan", { owner: "owner" });
    expect(a.getScan("scan")?.summary).toEqual({
      cachePermissionsWarning: true,
    });
    f.clock.value += 45_001;
    const b = f.open();
    b.acquireRun("other", "other-owner", 45_000);
    expect(a.recordCachePermissionsWarning("scan", "owner")).toBe(false);
    expect(a.getScan("scan")?.summary).toEqual({
      cachePermissionsWarning: true,
    });
  });
});
