import { expect, it } from "vitest";

import { setCell } from "../../scan-command/state-cell.js";
import type { UiProgressEvent } from "../cache-warning/dto.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { queueBlockingFixture, startAndWaitForIdle } from "./add-stream-blocking.fixture.js";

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
    const { fixture, gate, entered, blockPreflight } = await queueBlockingFixture({
      ok: false,
      reason: "failed",
      detail: "synthetic probe failure",
    });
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
