import { expect, it } from "vitest";

import { setCell } from "../../scan-command/state-cell.js";
import type { QueueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { queueBlockingFixture, startAndWaitForIdle } from "./add-stream-blocking.fixture.js";

const expectShutdownState = (fixture: QueueFixture, id: string): void => {
  expect(fixture.store.currentRun()).toBeUndefined();
  expect(fixture.store.scanRuns(id)).toHaveLength(1);
  expect(fixture.waiting).toHaveLength(1);
};

it(
  "shutdown aborts add-stream preparation before it creates another run",
  { timeout: 30_000 },
  async () => {
    const { fixture, gate, entered, blockPreflight } = await queueBlockingFixture({ ok: true });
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
