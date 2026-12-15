import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";

import { describe, expect, it } from "vitest";

import { setField, setRawField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { createMutableArray, type MutableArray } from "../lifecycle/mutable-collections.js";
import type { UiRouteContext } from "../resume/routes.js";
import { uiScanProgress } from "./sse.js";

/** Just enough of ServerResponse for the SSE route: an EventEmitter with
 * writeHead/write. */
type FakeSseRes = ServerResponse & { readonly writes: MutableArray<string> };

const fakeRes = (): ServerResponse => {
  const res = new EventEmitter() as unknown as FakeSseRes;
  setField(res, "writes", createMutableArray<string>());
  setRawField(res, "writeHead", () => undefined);
  setRawField(res, "end", () => undefined);
  setRawField(res, "write", (chunk: string) => {
    res.writes.push(chunk);
    return true;
  });
  return res;
};

const ctxFor = (): UiRouteContext =>
  ({
    store: {
      getScan: () => ({
        id: "s1",
        status: "completed",
        progressDone: 1,
        progressTotal: 1,
      }),
      consolidatedFiles: () => [],
      scanRuns: () => [],
    },
    readJsonBody: () => Promise.resolve(undefined),
    now: () => 0,
  }) as unknown as UiRouteContext;

describe("uiScanProgress", () => {
  it("cleans up on client error, not only on close", () => {
    splitStep0001();
  });

  it("emits stored perStream and streamActivity without a runManager", () => {
    const res = fakeRes();
    const ctx = {
      store: {
        getScan: () => ({
          id: "s1",
          status: "running",
          streams: ["agw"],
          progressDone: 1,
          progressTotal: 3,
          progress: {
            perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
            streamActivity: { agw: 2000 },
          },
        }),
        consolidatedFiles: () => [],
        scanRuns: () => [],
      },
      readJsonBody: () => Promise.resolve(undefined),
      now: () => 3000,
    } as unknown as UiRouteContext;
    splitStep0002(ctx, res);
  });
});

function splitStep0001(): void {
  const res = fakeRes();
  uiScanProgress(ctxFor(), res, "s1");
  expect(res.listenerCount("error")).toBe(1);
  expect(res.listenerCount("close")).toBe(1);
  expect(() => res.emit("error", new Error("EPIPE"))).not.toThrow();
}

function splitStep0002(ctx: UiRouteContext, res: ServerResponse): void {
  uiScanProgress(ctx, res, "s1");
  const writes = (res as unknown as { writes: string[] }).writes.join("");
  expect(writes).toContain('"agw"');
  expect(writes).toContain('"streamActivity"');
  res.emit("close");
}
