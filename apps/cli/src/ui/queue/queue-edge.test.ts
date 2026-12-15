import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { UiApiError } from "../add-stream/api.js";
import type { StartScanResult } from "../cache-warning/dto.js";
import { createMutableArray, type MutableArray } from "../lifecycle/mutable-collections.js";

const fixtures = createMutableArray<Awaited<ReturnType<typeof queueFixture>>>();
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
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  return {
    entered: entered.promise,
    release: () => gate.resolve(undefined),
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
    expect(f.manager.queue.snapshot().items.map((item) => item.ticketId)).toEqual([
      secondId,
      thirdId,
    ]);
    await vi.waitFor(() => expect(f.waiting).toHaveLength(1), {
      timeout: 30_000,
    });
    f.waiting[0]?.();
    await splitStep0001(f, secondId, thirdId);
  });

  splitStep0010();
});

async function caseStep0004(
  foreign: import("@codescan/history").HistoryStore,
  f: {
    root: string;
    repo: string;
    store: import("@codescan/history").HistoryStore;
    historyPath: string;
    manager: import("../resume/run-manager.js").UiRunManager;
    managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
    closeStore: () => void;
    waiting: MutableArray<() => void>;
    close: () => Promise<void>;
  },
  gate: { entered: Promise<void>; release: () => void; exec: () => Promise<{ readonly ok: true }> },
): Promise<void> {
  try {
    await splitStep0003(foreign, f, gate);
  } finally {
    gate.release();
    foreign.close();
  }
}

async function splitStep0001(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  secondId: string,
  thirdId: string,
): Promise<void> {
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
}

interface SplitStep0002Context {
  readonly foreign: import("@codescan/history").HistoryStore;
  readonly gate: {
    entered: Promise<undefined>;
    release: () => void;
    exec: () => Promise<{ readonly ok: true }>;
  };
  readonly f: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly id: string;
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { foreign, gate, f, id } = splitContext;
  foreign.releaseRun("foreign-owner");
  await gate.entered;
  expect(f.manager.queue.ticket(id)).toEqual({
    state: "queued",
    position: 1,
  });
  expect(f.store.listScans({ limit: 100, offset: 0 })).toEqual([]);
  gate.release();
  await vi.waitFor(() => expect(f.manager.queue.ticket(id)).toMatchObject({ state: "started" }));
  const status = f.manager.queue.ticket(id);
  if (status.state !== "started") throw new Error("expected a started ticket");
  expect(f.store.getScan(status.scanId)?.targetDir).toBe(f.repo);
}

async function splitStep0003(
  foreign: import("@codescan/history").HistoryStore,
  f: {
    root: string;
    repo: string;
    store: import("@codescan/history").HistoryStore;
    historyPath: string;
    manager: import("../resume/run-manager.js").UiRunManager;
    managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
    closeStore: () => void;
    waiting: MutableArray<() => void>;
    close: () => Promise<void>;
  },
  gate: { entered: Promise<void>; release: () => void; exec: () => Promise<{ readonly ok: true }> },
): Promise<void> {
  await splitStep0011(foreign, f, gate);
}

async function splitStep0004(
  foreign: import("@codescan/history").HistoryStore,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  gate: {
    entered: Promise<undefined>;
    release: () => void;
    exec: () => Promise<{ readonly ok: true }>;
  },
): Promise<void> {
  try {
    await splitStep0012(foreign, f, gate);
  } finally {
    gate.release();
    foreign.close();
  }
}

function splitStep0005(): void {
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
}

async function splitStep0006(gate: {
  entered: Promise<undefined>;
  release: () => void;
  exec: () => Promise<{ readonly ok: true }>;
}): Promise<void> {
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
    await splitStep0002({ foreign, gate, f, id });
  } finally {
    gate.release();
    foreign.close();
  }
}

async function splitStep0007(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  gate: {
    entered: Promise<undefined>;
    release: () => void;
    exec: () => Promise<{ readonly ok: true }>;
  },
): Promise<void> {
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
}

async function splitStep0008(): Promise<void> {
  const f = await setup();
  const request = {
    targetDir: f.repo,
    streams: ["oss"],
    ossTools: ["fio"] as const,
  };
  const first = scanId(await f.manager.queue.submit(request));
  await expect(f.manager.queue.submit({ ...request, resumeFrom: first })).rejects.toMatchObject({
    code: "scan-already-running",
  });
  await expect(
    f.manager.addStream(first, { detectorId: "oss", ossTools: ["gitleaks"] }),
  ).rejects.toMatchObject({ code: "scan-already-running" });
  expect(f.manager.queue.snapshot().items).toEqual([]);
}

function splitStep0009(): void {
  it("cancels a ticket during preflight without creating a scan", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    await splitStep0004(foreign, f, gate);
  });
  it("shutdown aborts queued preflight and waits for the lease to be released", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    const foreign = openHistory(f.historyPath);
    await caseStep0004(foreign, f, gate);
  });
  splitStep0005();
}

function splitStep0010(): void {
  it("rejects busy resume and add-stream requests without creating tickets", async () => {
    await splitStep0008();
  });
  it("publishes started only when its scan can be read from history", async () => {
    const gate = gatedPreflight();
    await splitStep0006(gate);
  });
  it("cancelling a direct start during preflight stops it and rejects the sender", async () => {
    const gate = gatedPreflight();
    const f = await setup({ preflightDeps: { exec: gate.exec } });
    await splitStep0007(f, gate);
  });
  splitStep0009();
}

async function splitStep0011(
  foreign: import("@codescan/history").HistoryStore,
  f: SplitType0001,
  gate: { entered: Promise<void>; release: () => void; exec: () => Promise<{ readonly ok: true }> },
): Promise<void> {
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
}

async function splitStep0012(
  foreign: import("@codescan/history").HistoryStore,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  gate: {
    entered: Promise<undefined>;
    release: () => void;
    exec: () => Promise<{ readonly ok: true }>;
  },
): Promise<void> {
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
}

interface SplitType0001 {
  root: string;
  repo: string;
  store: import("@codescan/history").HistoryStore;
  historyPath: string;
  manager: import("../resume/run-manager.js").UiRunManager;
  managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
  closeStore: () => void;
  waiting: MutableArray<() => void>;
  close: () => Promise<void>;
}
