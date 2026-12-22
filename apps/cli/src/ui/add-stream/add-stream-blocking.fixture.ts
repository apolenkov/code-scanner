import { expect, vi } from "vitest";

import { createStateCell, type StateCell } from "../../scan-command/state-cell.js";
import type { QueueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import type { UiRunManagerOptions } from "../resume/run-operations.js";

type PreflightExec = NonNullable<NonNullable<UiRunManagerOptions["preflightDeps"]>["exec"]>;
type PreflightExecResult = Awaited<ReturnType<PreflightExec>>;

export interface BlockingPreflightFixture {
  readonly fixture: QueueFixture;
  readonly gate: PromiseWithResolvers<undefined>;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly blockPreflight: StateCell<boolean>;
}

export const queueBlockingFixture = async (
  onBlocked: PreflightExecResult,
): Promise<BlockingPreflightFixture> => {
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const blockPreflight = createStateCell(false);
  const fixture = await queueFixture({
    preflightDeps: {
      exec: async () => {
        if (blockPreflight.get()) {
          entered.resolve(undefined);
          await gate.promise;
          return onBlocked;
        }
        return { ok: true as const };
      },
    },
  });
  return { fixture, gate, entered, blockPreflight };
};

export const startAndWaitForIdle = async (fixture: QueueFixture): Promise<string> => {
  const { id } = await fixture.manager.start({
    targetDir: fixture.repo,
    streams: ["oss"],
    ossTools: ["fio"],
  });
  await vi.waitFor(
    () => {
      expect(fixture.waiting).toHaveLength(1);
    },
    { timeout: 30_000 },
  );
  fixture.waiting[0]?.();
  await vi.waitFor(
    () => {
      expect(fixture.store.currentRun()).toBeUndefined();
    },
    { timeout: 30_000 },
  );
  return id;
};
