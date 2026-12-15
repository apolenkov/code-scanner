import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, onTestFinished } from "vitest";

import type { HistoryStore, OpenScanInput } from "../history-contract/history-store.js";
import { openHistory } from "../open-history/open-history.js";
import { type TestClock, testClock } from "../stream-state/test-clock.fixture.js";

interface QueueFixture {
  readonly root: string;
  readonly path: string;
  readonly clock: TestClock;
  readonly open: () => HistoryStore;
}

const fixture = (): QueueFixture => {
  const root = mkdtempSync(join(tmpdir(), "codescan-queue-db-"));
  onTestFinished(() => {
    rmSync(root, { recursive: true, force: true });
  });
  const path = join(root, "history.db");
  const clock = testClock(100_000);
  const open = (): HistoryStore => {
    const store = openHistory(path, { now: clock.now });
    onTestFinished(() => {
      store.close();
    });
    return store;
  };
  return { root, path, clock, open };
};

const request = {
  targetDir: "/synthetic/repo",
  streams: ["oss"],
  ossTools: ["fio"] as const,
};

const enqueue = (
  store: HistoryStore,
  id = "ticket-1",
): ReturnType<HistoryStore["scanQueue"]["enqueue"]> =>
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

const withRawDb = <T>(dbPath: string, action: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(dbPath);
  try {
    return action(db);
  } finally {
    db.close();
  }
};

const readOnlyDb = <T>(dbPath: string, action: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return action(db);
  } finally {
    db.close();
  }
};

const readPersistedRequest = (dbPath: string): { readonly raw: string; readonly parsed: unknown } =>
  readOnlyDb(dbPath, (db) => {
    const raw = String(db.prepare("SELECT request_json FROM queued_scans").get()?.request_json);
    return { raw, parsed: JSON.parse(raw) as unknown };
  });

const enqueueAndCancelMany = (store: HistoryStore, prefix: string, count: number): void => {
  Array.from({ length: count }, (_, index) => `${prefix}-${String(index)}`).forEach((id) => {
    enqueue(store, id);
    store.scanQueue.cancel(id, 45_000);
  });
};

const queuedCount = (dbPath: string): unknown =>
  readOnlyDb(dbPath, (db) => db.prepare("SELECT COUNT(*) AS n FROM queued_scans").get()?.n);

const corruptRequest = (dbPath: string, ticketId: string): void => {
  withRawDb(dbPath, (db) => {
    db.prepare("UPDATE queued_scans SET request_json = ? WHERE ticket_id = ?").run(
      "{synthetic-secret",
      ticketId,
    );
  });
};

const requeueStartedTicket = (dbPath: string, ticketId: string): void => {
  withRawDb(dbPath, (db) => {
    db.prepare(
      "UPDATE queued_scans SET state = 'queued', request_json = ? WHERE ticket_id = ?",
    ).run(JSON.stringify({ v: 1, ...request, deadlineAt: new Date(1).toISOString() }), ticketId);
  });
};

const reopenTicketsTest = (): void => {
  it("keeps queued tickets across a reopen and pins queue storage permissions", () => {
    const f = fixture();
    enqueue(f.open());
    expect(statSync(f.root).mode & 0o777).toBe(0o700);
    expect(statSync(f.path).mode & 0o777).toBe(0o600);
    expect(
      f
        .open()
        .scanQueue.pending()
        .map((row) => row.ticketId),
    ).toEqual(["ticket-1"]);
  });
};

const malformedRequests = [
  { ...request, targetDir: "https://user:synthetic@example.invalid" },
  { ...request, streams: ["token=synthetic"] },
];

const expectMalformedRejected = (store: HistoryStore): void => {
  malformedRequests.forEach((bad) => {
    expect(() =>
      store.scanQueue.enqueue({
        ticketId: "bad",
        enqueuedAt: 1,
        request: bad,
      }),
    ).toThrow("queue-request-invalid");
  });
};

const runPersistedRequest = (): void => {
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
  const { raw, parsed } = readPersistedRequest(f.path);
  expect(parsed).toEqual({ v: 1, ...request });
  expect(raw).not.toMatch(/synthetic-token|synthetic-value|example.invalid/);
  expectMalformedRejected(store);
  expect(store.scanQueue.pending()).toHaveLength(1);
};

const persistedRequestTest = (): void => {
  it(
    "persists only allowed parameters and rejects URL targets or invalid stream identifiers",
    runPersistedRequest,
  );
};

const fifoCapTest = (): void => {
  it("preserves FIFO at equal timestamps and caps the shared queue at twenty", () => {
    const f = fixture();
    const a = f.open();
    const b = f.open();
    Array.from({ length: 20 }, (_, index) => index).forEach((index) => {
      enqueue(index % 2 === 0 ? a : b, `ticket-${String(index)}`);
    });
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
};

const fifoHeadTest = (): void => {
  it("claims only the FIFO head and recovers a stale owner with the same scan identity", () => {
    const f = fixture();
    const a = f.open();
    const b = f.open();
    enqueue(a);
    enqueue(a, "ticket-2");
    expect(b.scanQueue.acquire("ticket-2", "ticket-2", "b", 45_000)).toBeUndefined();
    expect(a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000)).toBe("a");
    expect(b.scanQueue.acquire("ticket-1", "ticket-1", "b", 45_000)).toBeUndefined();
    expect(b.scanQueue.recover("ticket-1", 45_000, "deadline-past")).toBe(false);
    f.clock.advance(45_001);
    expect(b.scanQueue.acquire("ticket-1", "ticket-1", "b", 45_000)).toBe("b");
    expect(a.scanQueue.fail("ticket-1", "preflight-failed", 45_000, "a")).toBe(false);
    expect(b.scanQueue.fail("ticket-1", "preflight-failed", 45_000, "b")).toBe(true);
    expect(a.scanQueue.get("ticket-1")?.state).toBe("failed");
  });
};

const corruptInputTest = (): void => {
  it("turns corrupt persisted input into a safe failed receipt and continues the queue", () => {
    const f = fixture();
    const store = f.open();
    enqueue(store);
    enqueue(store, "next");
    corruptRequest(f.path, "ticket-1");
    expect(store.scanQueue.recover("ticket-1", 45_000)).toBe(true);
    expect(store.scanQueue.get("ticket-1")).toMatchObject({
      state: "failed",
      errorCode: "queue-request-invalid",
      request: undefined,
    });
    expect(store.scanQueue.pending().map((row) => row.ticketId)).toEqual(["next"]);
  });
};

const creationRaceTest = (): void => {
  it("commits scan creation and started together, and cancellation prevents creation", () => {
    const f = fixture();
    const a = f.open();
    const b = f.open();
    enqueue(a);
    a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000);
    expect(b.scanQueue.cancel("ticket-1", 45_000)).toBe(true);
    expect(a.pulseRun("a").stopRequested).toBe(true);
    expect(() => a.openScan(scanInput("ticket-1"), "a")).toThrow("ownership lost");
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
    expect(a.scanQueue.fail("next", "preflight-failed", 45_000, "a2")).toBe(false);
    a.finishScan("next", "failed", undefined, 100_001, { owner: "a2" });
    expect(b.scanQueue.get("next")?.state).toBe("started");
    expect(b.getScan("next")?.status).toBe("failed");
  });
};

const recoverExistingTest = (): void => {
  it("recovers an existing scan ahead of expiry and never reclaims it", () => {
    const f = fixture();
    const a = f.open();
    enqueue(a);
    a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000);
    a.openScan(scanInput("ticket-1"), "a");
    requeueStartedTicket(f.path, "ticket-1");
    f.clock.advance(45_001);
    expect(a.scanQueue.recover("ticket-1", 45_000, "preflight-failed")).toBe(true);
    expect(a.scanQueue.get("ticket-1")).toMatchObject({
      state: "started",
      scanId: "ticket-1",
      request: undefined,
    });
    expect(a.scanQueue.acquire("ticket-1", "ticket-1", "b", 45_000)).toBeUndefined();
    expect(a.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
  });
};

const pruneTest = (): void => {
  it("prunes only old terminal receipts at the existing hundred-ticket bound", () => {
    const f = fixture();
    const store = f.open();
    enqueue(store, "pending");
    enqueueAndCancelMany(store, "cancel", 105);
    expect(store.scanQueue.get("cancel-0")).toBeUndefined();
    expect(store.scanQueue.get("cancel-104")?.state).toBe("cancelled");
    expect(store.scanQueue.get("pending")?.state).toBe("queued");
  });
};

const cancelledClaimTest = (): void => {
  it.each([0, 45_001])(
    "keeps a cancelled claim fenced during receipt churn after %s ms without a steal",
    (elapsed) => {
      const f = fixture();
      const a = f.open();
      const b = f.open();
      enqueue(a, "old-receipt");
      b.scanQueue.cancel("old-receipt", 45_000);
      enqueue(a);
      expect(a.scanQueue.acquire("ticket-1", "ticket-1", "a", 45_000)).toBe("a");
      expect(b.scanQueue.cancel("ticket-1", 45_000)).toBe(true);
      f.clock.advance(elapsed);
      enqueueAndCancelMany(b, "churn", 105);
      expect(() => a.openScan(scanInput("ticket-1"), "a")).toThrow("ownership lost");
      expect(a.getScan("ticket-1")).toBeUndefined();
      expect(a.scanRuns("ticket-1")).toHaveLength(0);
      expect(b.scanQueue.get("ticket-1")?.state).toBe("cancelled");
      expect(b.scanQueue.get("old-receipt")).toBeUndefined();
      expect(queuedCount(f.path)).toBe(100);
      a.releaseRun("a");
      enqueue(b, "after-release");
      expect(b.scanQueue.get("ticket-1")).toBeUndefined();
    },
  );
};

const warningResumeTest = (): void => {
  it("retains only a validated warning through resume and fences stale diagnostic writes", () => {
    const f = fixture();
    const a = f.open();
    a.acquireRun("scan", "owner", 45_000);
    a.openScan(scanInput("scan"), "owner");
    expect(a.recordCachePermissionsWarning("scan", "owner")).toBe(true);
    a.finishScan("scan", "completed", { durationMs: 123, counts: { files: 10 } }, 100_001, {
      owner: "owner",
    });
    a.resumeScan("scan", { owner: "owner" });
    expect(a.getScan("scan")?.summary).toEqual({
      cachePermissionsWarning: true,
    });
    f.clock.advance(45_001);
    const b = f.open();
    b.acquireRun("other", "other-owner", 45_000);
    expect(a.recordCachePermissionsWarning("scan", "owner")).toBe(false);
    expect(a.getScan("scan")?.summary).toEqual({
      cachePermissionsWarning: true,
    });
  });
};

const queueBasicsTests = (): void => {
  reopenTicketsTest();
  persistedRequestTest();
  fifoCapTest();
  fifoHeadTest();
  corruptInputTest();
  creationRaceTest();
};

const queueRecoveryTests = (): void => {
  recoverExistingTest();
  pruneTest();
  cancelledClaimTest();
  warningResumeTest();
};

describe("persistent scan queue", () => {
  queueBasicsTests();
  queueRecoveryTests();
});
