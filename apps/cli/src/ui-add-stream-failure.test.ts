import { expect, it, vi } from "vitest";

import { queueFixture } from "./test-utils/ui-queue-fixture.js";
import type { UiProgressEvent } from "./ui-dto.js";

it(
  "emits a terminal event to add-stream subscribers when preparation fails",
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
      const events: UiProgressEvent[] = [];
      const adding = fixture.manager.addStream(id, {
        detectorId: "oss",
        ossTools: ["gitleaks"],
      });
      await entered.promise;
      const unsub = fixture.manager.subscribe(id, (event) => {
        events.push(event);
      });
      gate.resolve();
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
    } finally {
      gate.resolve();
      await fixture.close();
    }
  },
);
