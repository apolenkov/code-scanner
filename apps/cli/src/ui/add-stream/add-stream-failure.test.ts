import { expect, it, vi } from "vitest";

import { createStateCell, setCell, type StateCell } from "../../scan-command/state-cell.js";
import type { QueueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import type { UiProgressEvent } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";

interface BlockingPreflightFixture {
  readonly fixture: QueueFixture;
  readonly gate: PromiseWithResolvers<undefined>;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly blockPreflight: StateCell<boolean>;
}

const queueBlockingFixture = async (): Promise<BlockingPreflightFixture> => {
  const gate = Promise.withResolvers<undefined>();
  const entered = Promise.withResolvers<undefined>();
  const blockPreflight = createStateCell(false);
  const fixture = await queueFixture({
    preflightDeps: {
      exec: async () => {
        if (blockPreflight.get()) {
          entered.resolve(undefined);
          await gate.promise;
          return {
            ok: false as const,
            reason: "failed" as const,
            detail: "synthetic probe failure",
          };
        }
        return { ok: true as const };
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

const expectTerminalFailure = (events: readonly UiProgressEvent[]): void => {
  expect(events).toEqual([
    {
      type: "done",
      data: { status: "failed", at: expect.any(Number) as unknown },
    },
  ]);
};

it(
  "emits a terminal event to add-stream subscribers when preparation fails",
  { timeout: 30_000 },
  async () => {
    const { fixture, gate, entered, blockPreflight } = await queueBlockingFixture();
    try {
      const id = await startAndWaitForIdle(fixture);
      setCell(blockPreflight, true);
      const events = createMutableArray<UiProgressEvent>();
      const adding = fixture.manager.addStream(id, {
        detectorId: "oss",
        ossTools: ["gitleaks"],
      });
      await entered.promise;
      const unsub = fixture.manager.subscribe(id, (event) => {
        events.push(event);
      });
      gate.resolve(undefined);
      await expect(adding).rejects.toMatchObject({
        code: "preflight-failed",
      });
      unsub();
      expectTerminalFailure(events);
    } finally {
      gate.resolve(undefined);
      await fixture.close();
    }
  },
);
