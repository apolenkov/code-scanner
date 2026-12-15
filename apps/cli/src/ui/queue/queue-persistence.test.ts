import { spawn } from "node:child_process";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createStateCell, setCell, updateCell } from "../../scan-command/state-cell.js";
import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { UiApiError } from "../add-stream/api.js";
import { createMutableArray, type MutableArray } from "../lifecycle/mutable-collections.js";
import { createUiRunManager } from "../resume/run-manager.js";
import { createUiPersistentScanQueue } from "../scan-deps/scan-queue.js";

const CHILD_STDERR_LIMIT = 2048;
const fixtures = createMutableArray<Awaited<ReturnType<typeof queueFixture>>>();
const extra = createMutableArray<ReturnType<typeof createUiRunManager>>();
const stores = createMutableArray<ReturnType<typeof openHistory>>();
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
  result: Awaited<ReturnType<ReturnType<typeof createUiRunManager>["queue"]["submit"]>>,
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

describe("persistent UI queue", { timeout: 30_000 }, () => {
  it.each(["cancelled", "deadline-past"] as const)(
    "reports durable %s when the initial start loses its claim",
    async (terminal) => {
      const f = await setup();
      await f.manager.shutdown();
      const queue = createUiPersistentScanQueue({
        ...splitObject0001(f, terminal),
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

  splitStep0021();
});

async function caseSetup0001(
  entered: PromiseWithResolvers<undefined>,
  gate: PromiseWithResolvers<undefined>,
): Promise<{
  root: string;
  repo: string;
  store: import("@codescan/history").HistoryStore;
  historyPath: string;
  manager: import("../resume/run-manager.js").UiRunManager;
  managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
  closeStore: () => void;
  waiting: MutableArray<() => void>;
  close: () => Promise<void>;
}> {
  return await setup({
    preflightDeps: {
      exec: async () => {
        entered.resolve(undefined);
        await gate.promise;
        return { ok: true };
      },
    },
  });
}

async function caseStep0002(
  context: Readonly<{
    readonly foreign: import("@codescan/history").HistoryStore;
    readonly f: {
      root: string;
      repo: string;
      store: import("@codescan/history").HistoryStore;
      historyPath: string;
      manager: import("../resume/run-manager.js").UiRunManager;
      managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
      closeStore: () => void;
      waiting: MutableArray<() => void>;
      close: () => Promise<void>;
    };
    readonly entered: PromiseWithResolvers<undefined>;
    readonly other: {
      store: import("@codescan/history").HistoryStore;
      manager: import("../resume/run-manager.js").UiRunManager;
    };
    readonly gate: PromiseWithResolvers<undefined>;
  }>,
): Promise<void> {
  await splitStep0003(context);
}

interface SplitStep0001Context {
  readonly f: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly before: readonly import("./queue-dto.js").ApiQueueItem[];
  readonly foreign: import("@codescan/history").HistoryStore;
  readonly ids: string[];
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { f, before, foreign, ids } = splitContext;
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
  expect(restored.store.listScans({ limit: 10, offset: 0 })).toHaveLength(2);
}

interface SplitStep0002Context {
  readonly restored: {
    store: import("@codescan/history").HistoryStore;
    manager: import("../resume/run-manager.js").UiRunManager;
  };
  readonly expired: string;
  readonly foreign: import("@codescan/history").HistoryStore;
  readonly missing: string;
  readonly valid: string;
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { restored, expired, foreign, missing, valid } = splitContext;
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
}

async function splitStep0003(
  context: Readonly<{
    readonly foreign: import("@codescan/history").HistoryStore;
    readonly f: {
      root: string;
      repo: string;
      store: import("@codescan/history").HistoryStore;
      historyPath: string;
      manager: import("../resume/run-manager.js").UiRunManager;
      managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
      closeStore: () => void;
      waiting: MutableArray<() => void>;
      close: () => Promise<void>;
    };
    readonly entered: PromiseWithResolvers<undefined>;
    readonly other: {
      store: import("@codescan/history").HistoryStore;
      manager: import("../resume/run-manager.js").UiRunManager;
    };
    readonly gate: PromiseWithResolvers<undefined>;
  }>,
): Promise<void> {
  await splitStep0022(context);
}

interface SplitStep0004Context {
  readonly child: import("node:child_process").ChildProcessByStdio<
    null,
    import("node:stream").Readable,
    import("node:stream").Readable
  >;
  readonly output: import("../../scan-command/state-cell.js").StateCell<string>;
  readonly errors: import("../../scan-command/state-cell.js").StateCell<string>;
  readonly timeout: NodeJS.Timeout;
  readonly reject: (reason?: unknown) => void;
  readonly resolve: (value: boolean | PromiseLike<boolean>) => void;
}
function splitStep0004(splitContext: SplitStep0004Context): void {
  const { child, output, errors, timeout, reject, resolve } = splitContext;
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
}

function splitStep0005(
  child: import("node:child_process").ChildProcessByStdio<
    null,
    import("node:stream").Readable,
    import("node:stream").Readable
  >,
  reject: (reason?: unknown) => void,
  resolve: (value: boolean | PromiseLike<boolean>) => void,
): void {
  const output = createStateCell("");
  const errors = createStateCell("");
  const timeout = setTimeout(() => {
    child.kill("SIGKILL");
    reject(new Error("claim process timeout"));
  }, 10_000);
  splitStep0004({ child, output, errors, timeout, reject, resolve });
}

async function splitStep0006(
  foreign: import("@codescan/history").HistoryStore,
  id: import("../../scan-command/state-cell.js").StateCell<string>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  foreign.acquireRun("foreign", "owner", 45_000);
  setCell(id, queuedId(await f.manager.queue.submit(requestFor(f.repo))));
  await f.manager.shutdown();
  foreign.releaseRun("owner");
}

async function splitStep0007(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  const results = await Promise.all([claim("worker-a"), claim("worker-b")]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
}

async function splitStep0008(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0007(claim, f);
}

async function splitStep0009(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0008(claim, f);
}

async function splitStep0010(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0009(claim, f);
}

async function splitStep0011(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0010(claim, f);
}

async function splitStep0012(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0011(claim, f);
}

async function splitStep0013(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0012(claim, f);
}

async function splitStep0014(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0013(claim, f);
}

async function splitStep0015(
  claim: (owner: string) => Promise<boolean>,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): Promise<void> {
  await splitStep0014(claim, f);
}

type SplitArray0001Type = readonly string[];
function splitArray0001(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  id: import("../../scan-command/state-cell.js").StateCell<string>,
  owner: string,
): SplitArray0001Type {
  return [
    "--import",
    "tsx",
    "--conditions=source",
    "--input-type=module",
    "-e",
    "import {openHistory} from '@codescan/history'; const s=openHistory(process.argv[1]); const claimed=s.scanQueue.acquire(process.argv[2],process.argv[2],process.argv[3],45000); s.close(); process.stdout.write(JSON.stringify(claimed !== undefined));",
    f.historyPath,
    id.get(),
    owner,
  ];
}

type SplitObject0001Type = Pick<
  import("../scan-deps/scan-queue-types.js").QueueDeps,
  "store" | "now" | "staleMs" | "pollIntervalMs" | "start"
>;
function splitObject0001(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  terminal: "cancelled" | "deadline-past",
): SplitObject0001Type {
  return {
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
  };
}

type SplitObject0002Type = Pick<
  import("node:child_process").SpawnOptionsWithStdioTuple<
    import("node:child_process").StdioNull,
    import("node:child_process").StdioPipe,
    import("node:child_process").StdioPipe
  >,
  "env" | "stdio"
>;
function splitObject0002(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
): SplitObject0002Type {
  return {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: f.root,
    },
    stdio: ["ignore", "pipe", "pipe"],
  };
}

function splitStep0016(): void {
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
      await splitStep0002({ restored, expired, foreign, missing, valid });
    } finally {
      foreign.close();
    }
  });
}

async function splitStep0017(
  foreign: import("@codescan/history").HistoryStore,
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  other: {
    store: import("@codescan/history").HistoryStore;
    manager: import("../resume/run-manager.js").UiRunManager;
  },
): Promise<void> {
  try {
    foreign.acquireRun("foreign", "owner", 45_000);
    const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
    expect(other.manager.queue.snapshot().items[0]?.ticketId).toBe(id);
    foreign.releaseRun("owner");
    await vi.waitFor(() => expect(f.manager.queue.ticket(id)).toMatchObject({ state: "started" }));
    expect(other.manager.queue.ticket(id)).toEqual(f.manager.queue.ticket(id));
    expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
    await vi.waitFor(() => expect(f.waiting).toHaveLength(1));
    f.waiting[0]?.();
    await vi.waitFor(() => expect(f.store.currentRun()).toBeUndefined());
    await new Promise((resolve) => setTimeout(resolve, 75));
    expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(1);
  } finally {
    foreign.close();
  }
}

function splitStep0018(): void {
  it("shares terminal tickets and starts each ticket only once across two managers", async () => {
    const f = await setup();
    const other = reopen(f);
    const foreign = openHistory(f.historyPath);
    await splitStep0017(foreign, f, other);
  });
  it("lets a foreign cancel during preflight prevent scan creation", async () => {
    const entered = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    const f = await caseSetup0001(entered, gate);
    const foreign = openHistory(f.historyPath);
    const other = reopen(f);
    await caseStep0002({ foreign, f, entered, other, gate });
  });
  splitStep0016();
}

async function splitStep0019(): Promise<void> {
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
    await splitStep0001({ f, before, foreign, ids });
  } finally {
    foreign.close();
  }
}

async function splitStep0020(
  f: Awaited<ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>>,
  id: import("../../scan-command/state-cell.js").StateCell<string>,
): Promise<void> {
  const claim = (owner: string) =>
    new Promise<boolean>((resolve, reject) => {
      const child = spawn(process.execPath, [...splitArray0001(f, id, owner)], {
        ...splitObject0002(f),
      });
      splitStep0005(child, reject, resolve);
    });
  await splitStep0015(claim, f);
}

function splitStep0021(): void {
  it("grants one claim when two real processes contend for the same pending ticket", async () => {
    const f = await setup();
    const foreign = openHistory(f.historyPath);
    const id = createStateCell<string>(undefined as unknown as string);
    try {
      await splitStep0006(foreign, id, f);
    } finally {
      foreign.close();
    }
    await splitStep0020(f, id);
  });
  it("restores identity and order after closing the database, and pumps without another submit", async () => {
    await splitStep0019();
  });
  splitStep0018();
}

async function splitStep0022(context: SplitType0001): Promise<void> {
  const { foreign, f, entered, other, gate } = context;
  try {
    foreign.acquireRun("foreign", "owner", 45_000);
    const id = queuedId(await f.manager.queue.submit(requestFor(f.repo)));
    foreign.releaseRun("owner");
    await entered.promise;
    other.manager.queue.cancel(id);
    gate.resolve(undefined);
    await vi.waitFor(() => expect(f.store.currentRun()).toBeUndefined());
    expect(f.manager.queue.ticket(id)).toEqual({ state: "cancelled" });
    expect(f.store.listScans({ limit: 10, offset: 0 })).toHaveLength(0);
  } finally {
    gate.resolve(undefined);
    foreign.close();
  }
}

type SplitType0001 = Readonly<{
  readonly foreign: import("@codescan/history").HistoryStore;
  readonly f: {
    root: string;
    repo: string;
    store: import("@codescan/history").HistoryStore;
    historyPath: string;
    manager: import("../resume/run-manager.js").UiRunManager;
    managerOptions: import("../resume/run-operations.js").UiRunManagerOptions;
    closeStore: () => void;
    waiting: MutableArray<() => void>;
    close: () => Promise<void>;
  };
  readonly entered: PromiseWithResolvers<undefined>;
  readonly other: {
    store: import("@codescan/history").HistoryStore;
    manager: import("../resume/run-manager.js").UiRunManager;
  };
  readonly gate: PromiseWithResolvers<undefined>;
}>;
