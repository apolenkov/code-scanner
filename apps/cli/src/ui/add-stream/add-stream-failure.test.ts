import { expect, it, vi } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { queueFixture } from "../../test-utils/ui-api/ui-queue-fixture.js";
import type { UiProgressEvent } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";

it(
  "emits a terminal event to add-stream subscribers when preparation fails",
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
    await splitStep0003({ fixture, blockPreflight, entered, gate });
  },
);

interface SplitStep0001Context {
  readonly entered: PromiseWithResolvers<undefined>;
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly id: string;
  readonly events: import("../lifecycle/mutable-array.js").MutableArray<UiProgressEvent>;
  readonly gate: PromiseWithResolvers<undefined>;
  readonly adding: Promise<{ readonly jobId: number }>;
}
async function splitStep0001(splitContext: SplitStep0001Context): Promise<void> {
  const { entered, fixture, id, events, gate, adding } = splitContext;
  await entered.promise;
  const unsub = fixture.manager.subscribe(id, (event) => {
    events.push(event);
  });
  gate.resolve(undefined);
  await expect(adding).rejects.toMatchObject({
    code: "preflight-failed",
  });
  unsub();
  expect(events).toEqual([
    {
      type: "done",
      data: { status: "failed", at: expect.any(Number) as unknown },
    },
  ]);
}

interface SplitStep0002Context {
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly blockPreflight: import("../../scan-command/state-cell.js").StateCell<boolean>;
  readonly id: string;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly gate: PromiseWithResolvers<undefined>;
}
async function splitStep0002(splitContext: SplitStep0002Context): Promise<void> {
  const { fixture, blockPreflight, id, entered, gate } = splitContext;
  await vi.waitFor(() => expect(fixture.waiting).toHaveLength(1), {
    timeout: 30_000,
  });
  fixture.waiting[0]?.();
  await vi.waitFor(() => expect(fixture.store.currentRun()).toBeUndefined(), {
    timeout: 30_000,
  });
  setCell(blockPreflight, true);
  const events = createMutableArray<UiProgressEvent>();
  const adding = fixture.manager.addStream(id, {
    detectorId: "oss",
    ossTools: ["gitleaks"],
  });
  await splitStep0001({ entered, fixture, id, events, gate, adding });
}

interface SplitStep0003Context {
  readonly fixture: Awaited<
    ReturnType<typeof import("../../test-utils/ui-api/ui-queue-fixture.js").queueFixture>
  >;
  readonly blockPreflight: import("../../scan-command/state-cell.js").StateCell<boolean>;
  readonly entered: PromiseWithResolvers<undefined>;
  readonly gate: PromiseWithResolvers<undefined>;
}
async function splitStep0003(splitContext: SplitStep0003Context): Promise<void> {
  const { fixture, blockPreflight, entered, gate } = splitContext;
  try {
    const { id } = await fixture.manager.start({
      targetDir: fixture.repo,
      streams: ["oss"],
      ossTools: ["fio"],
    });
    await splitStep0002({ fixture, blockPreflight, id, entered, gate });
  } finally {
    gate.resolve(undefined);
    await fixture.close();
  }
}
