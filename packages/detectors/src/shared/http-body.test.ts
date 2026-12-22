import { setImmediate } from "node:timers/promises";

import { describe, expect, it, vi } from "vitest";

import { readCappedBody } from "./http-body.js";

const abortFailure = (): Error => Object.assign(new Error("deadline"), { name: "AbortFailure" });

const abortedResponseTest = (): void => {
  it("observes a rejected reader when cancellation precedes body reading", async () => {
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.error(new Error("aborted response body"));
      },
    });
    await expect(
      readCappedBody(new Response(body), {
        maxBytes: 64,
        signal: AbortSignal.abort(),
        abortError: abortFailure,
        overflowError: () => new Error("body overflow"),
      }),
    ).rejects.toMatchObject({ name: "AbortFailure" });
    // Let Node report an unobserved reader rejection to the test runner.
    await setImmediate();
  });
};

const abortMidReadTest = (): void => {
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
      abortError: abortFailure,
      overflowError: () => new Error("body overflow"),
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortFailure" });
  });
};

const overflowTest = (): void => {
  it("overflow still cancels the stream and reports the overflow error", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new Uint8Array(80));
      },
      cancel,
    });

    await expect(
      readCappedBody(new Response(body), {
        maxBytes: 64,
        signal: new AbortController().signal,
        abortError: abortFailure,
        overflowError: () => new Error("body overflow"),
      }),
    ).rejects.toThrow("body overflow");
    expect(cancel).toHaveBeenCalledOnce();
  });
};

const manyChunksTest = (): void => {
  it("reads a body of 60 000 chunks without copying the accumulator per chunk", async () => {
    const pulls = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        pulls();
        if (pulls.mock.calls.length > 60_000) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(20).fill(97));
      },
    });
    const text = await readCappedBody(new Response(body), {
      maxBytes: 2_000_000,
      signal: new AbortController().signal,
      abortError: abortFailure,
      overflowError: () => new Error("body overflow"),
    });
    expect(text).toHaveLength(1_200_000);
    expect(text.startsWith("a")).toBe(true);
    expect(text.endsWith("a")).toBe(true);
  });
};

describe("readCappedBody abort handling", () => {
  abortedResponseTest();
  abortMidReadTest();
  overflowTest();
});

describe("readCappedBody many chunks", () => {
  manyChunksTest();
});
