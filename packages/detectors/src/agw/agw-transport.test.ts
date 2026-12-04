import { describe, expect, it } from "vitest";

import type { AgwFetch } from "./agw.client.js";
import { AGW_ERR } from "./agw.errors.js";
import { requestWithRetry } from "./agw-transport.js";

const step = {
  url: "https://agw.corp/v1/check",
  init: {},
  httpError: AGW_ERR.submitHttp,
  expectedStatus: 200,
} as const;

describe("requestWithRetry with an expired deadline", () => {
  it("rejects with the deadline code and leaks no unhandled rejection", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      seen.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    // A plain async function, not vi.fn: the mock wrapper parks its own
    // handler on the returned promise and would hide the leak.
    let calls = 0;
    const fetchImpl: AgwFetch = () => {
      calls += 1;
      return Promise.reject(new Error("aborted by signal"));
    };

    try {
      await expect(
        requestWithRetry(step, fetchImpl, controller.signal, 0, 1024),
      ).rejects.toMatchObject({ code: AGW_ERR.deadline });
      // Give a stray unhandled rejection a turn to surface.
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    expect(calls).toBe(1);
    expect(seen).toEqual([]);
  });
});
