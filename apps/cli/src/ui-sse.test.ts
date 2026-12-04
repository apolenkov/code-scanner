import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";

import { describe, expect, it } from "vitest";

import type { UiRouteContext } from "./ui-routes.js";
import { uiScanProgress } from "./ui-sse.js";

/** Just enough of ServerResponse for the SSE route: an EventEmitter with
 * writeHead/write. */
const fakeRes = (): ServerResponse => {
  const res = new EventEmitter() as unknown as ServerResponse & {
    writes: string[];
  };
  Object.assign(res, { writes: [] as string[] });
  (res as unknown as { writeHead: () => void }).writeHead = () => undefined;
  (res as unknown as { end: () => void }).end = () => undefined;
  (res as unknown as { write: (chunk: string) => boolean }).write = (
    chunk: string,
  ) => {
    (res as unknown as { writes: string[] }).writes.push(chunk);
    return true;
  };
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
    const res = fakeRes();
    uiScanProgress(ctxFor(), res, "s1");

    // A destroyed socket surfaces as an `error` event on the response; the
    // route must have a listener for it, or Node turns it into an uncaught
    // exception and the ui process dies.
    expect(res.listenerCount("error")).toBe(1);
    expect(res.listenerCount("close")).toBe(1);
    expect(() => res.emit("error", new Error("EPIPE"))).not.toThrow();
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
    uiScanProgress(ctx, res, "s1");
    const writes = (res as unknown as { writes: string[] }).writes.join("");
    expect(writes).toContain('"agw"');
    expect(writes).toContain('"streamActivity"');
    res.emit("close");
  });
});
