import { describe, expect, it, vi } from "vitest";

import type { AgwFetch } from "./agw.client.js";
import { AGW_ERR } from "./agw.errors.js";
import { requestWithRetry } from "./agw-transport.js";

const step = {
  url: "https://agw.corp/v1/check",
  init: {},
  httpError: AGW_ERR.submitHttp,
  expectedStatus: 200,
} as const;

const expiredRequest = async (fetchImpl: AgwFetch, signal: AbortSignal): Promise<void> => {
  await expect(
    requestWithRetry({
      step,
      fetchImpl,
      signal,
      maxRetries: 0,
      maxResponseBytes: 1024,
    }),
  ).rejects.toMatchObject({ code: AGW_ERR.deadline });
};

describe("requestWithRetry with an expired deadline", () => {
  it("rejects with the deadline code and leaks no unhandled rejection", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen = vi.fn<(reason: unknown) => void>();
    const onUnhandled = (reason: unknown): void => {
      seen(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    // A plain async function, not vi.fn: the mock wrapper parks its own
    // handler on the returned promise and would hide the leak.
    const calls = vi.fn();
    const fetchImpl: AgwFetch = () => {
      calls();
      return Promise.reject(new Error("aborted by signal"));
    };

    try {
      await expiredRequest(fetchImpl, controller.signal);
      // Give a stray unhandled rejection a turn to surface.
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    expect(calls).toHaveBeenCalledTimes(1);
    expect(seen).not.toHaveBeenCalled();
  });
});
