import { setImmediate } from "node:timers/promises";

import { describe, expect, it } from "vitest";

import { readCappedBody } from "./http-body.js";

class AbortFailure extends Error {}

describe("readCappedBody abort handling", () => {
  it("observes a rejected reader when cancellation precedes body reading", async () => {
    const body = new ReadableStream<Uint8Array>({
      start: (controller) =>
        controller.error(new Error("aborted response body")),
    });
    await expect(
      readCappedBody(new Response(body), {
        maxBytes: 64,
        signal: AbortSignal.abort(),
        abortError: () => new AbortFailure("deadline"),
        overflowError: () => new Error("body overflow"),
      }),
    ).rejects.toBeInstanceOf(AbortFailure);
    // Let Node report an unobserved reader rejection to the test runner.
    await setImmediate();
  });

  it("abort mid-read surfaces the abort error, not a releaseLock TypeError", async () => {
    const controller = new AbortController();
    // A stream that never enqueues: the outstanding read() stays pending,
    // so releaseLock() would throw a TypeError and mask the abort error.
    const body = new ReadableStream<Uint8Array>({
      start: () => undefined,
    });

    const pending = readCappedBody(new Response(body), {
      maxBytes: 64,
      signal: controller.signal,
      abortError: () => new AbortFailure("deadline"),
      overflowError: () => new Error("body overflow"),
    });
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(AbortFailure);
  });

  it("overflow still cancels the stream and reports the overflow error", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new Uint8Array(80));
      },
      cancel: () => {
        cancelled = true;
      },
    });

    await expect(
      readCappedBody(new Response(body), {
        maxBytes: 64,
        signal: new AbortController().signal,
        abortError: () => new AbortFailure("deadline"),
        overflowError: () => new Error("body overflow"),
      }),
    ).rejects.toThrow("body overflow");
    expect(cancelled).toBe(true);
  });
});
