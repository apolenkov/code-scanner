import { expect, it, vi } from "vitest";

import { queueFixture } from "../test-utils/ui-queue-fixture.js";

it(
  "shutdown aborts add-stream preparation before it creates another run",
  { timeout: 30_000 },
  async () => {
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let blockPreflight = false;
    const fixture = await queueFixture({
      preflightDeps: {
        exec: async () => {
          if (blockPreflight) {
            entered.resolve();
            await gate.promise;
          }
          return { ok: true };
        },
      },
    });
    try {
      const { id } = await fixture.manager.start({
        targetDir: fixture.repo,
        streams: ["oss"],
        ossTools: ["fio"],
      });
      await vi.waitFor(() => expect(fixture.waiting).toHaveLength(1), {
        timeout: 30_000,
      });
      fixture.waiting[0]?.();
      await vi.waitFor(
        () => expect(fixture.store.currentRun()).toBeUndefined(),
        { timeout: 30_000 },
      );
      blockPreflight = true;
      const adding = fixture.manager.addStream(id, {
        detectorId: "oss",
        ossTools: ["gitleaks"],
      });
      await entered.promise;
      const shutdown = fixture.manager.shutdown();
      gate.resolve();
      const [result] = await Promise.allSettled([adding, shutdown]);
      expect(result).toMatchObject({
        status: "rejected",
        reason: { code: "not-running" },
      });
      await shutdown;
      expect(fixture.store.currentRun()).toBeUndefined();
      expect(fixture.store.scanRuns(id)).toHaveLength(1);
      expect(fixture.waiting).toHaveLength(1);
    } finally {
      gate.resolve();
      await fixture.close();
    }
  },
);
