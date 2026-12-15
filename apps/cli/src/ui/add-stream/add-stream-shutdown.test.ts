import { expect, it, vi } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";

it(
  "shutdown aborts add-stream preparation before it creates another run",
  { timeout: 30_000 },
  async () => {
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
    await splitStep0002({ fixture, blockPreflight, entered, gate });
  },
);

interface SplitStep0001Context {
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly id: string;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly gate: PromiseWithResolvers<undefined>;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { fixture, id, entered, gate } = splitContext;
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
  expect(fixture.store.currentRun()).toBeUndefined();
  expect(fixture.store.scanRuns(id)).toHaveLength(1);
  expect(fixture.waiting).toHaveLength(1);
}

interface SplitStep0002Context {
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly blockPreflight: import("../../scan-command/state-cell.js").StateCell<boolean>;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly gate: PromiseWithResolvers<undefined>;
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { fixture, blockPreflight, entered, gate } = splitContext;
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
    await vi.waitFor(() => expect(fixture.store.currentRun()).toBeUndefined(), {
      timeout: 30_000,
    });
    setCell(blockPreflight, true);
    await splitStep0001({ fixture, id, entered, gate });
  } finally {
    gate.resolve(undefined);
    await fixture.close();
  }
}
