import { expect, it, vi } from "vitest";

import { createStateCell, setCell, type StateCell } from "../../scan-command/state-cell.js";
import type { QueueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";

interface BlockingShutdownFixture {
  readonly fixture: QueueFixture;
  readonly gate: PromiseWithResolvers<undefined>;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly blockPreflight: StateCell<boolean>;
}

const queueBlockingFixture = async (): Promise<BlockingShutdownFixture> => {
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const blockPreflight = createStateCell(false);
  const fixture = await queueFixture({
    preflightDeps: {
      exec: async () => {
        if (blockPreflight.get()) {
          entered.resolve(undefined);
          await gate.promise;
        }
        return { ok: true };
      },
    },
  });
  return { fixture, gate, entered, blockPreflight };
};

const startAndWaitForIdle = async (fixture: QueueFixture): Promise<string> => {
  const { id } = await fixture.manager.start({
    targetDir: fixture.repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  await vi.waitFor(() => expect(fixture.waiting).toHaveLength(1), {
    timeout: 30_000,
  });
  fixture.waiting[0]?.();
  await vi.waitFor(() => expect(fixture.store.currentRun()).toBeUndefined(), {
    timeout: 30_000,
  });
  return id;
};

const expectShutdownState = (fixture: QueueFixture, id: string): void => {
  expect(fixture.store.currentRun()).toBeUndefined();
  expect(fixture.store.scanRuns(id)).toHaveLength(1);
  expect(fixture.waiting).toHaveLength(1);
};

it(
  "shutdown aborts add-stream preparation before it creates another run",
  { timeout: 30_000 },
  async () => {
    const { fixture, gate, entered, blockPreflight } = await queueBlockingFixture();
    try {
      const id = await startAndWaitForIdle(fixture);
      setCell(blockPreflight, true);
      const adding = fixture.manager.addStream(id, {
        detectorId: "oss",
        ossTools: ["gitleaks"],
      });
      await entered.promise;
      const shutdown = fixture.manager.shutdown();
      gate.resolve(undefined);
      const [result] = await Promise.allSettled([adding, shutdown]);
      expect(result).toMatchObject({
        status: "rejected",
        reason: { code: "not-running" },
      });
      await shutdown;
      expectShutdownState(fixture, id);
    } finally {
      gate.resolve(undefined);
      await fixture.close();
    }
  },
);
