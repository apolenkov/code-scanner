import { describe, expect, it } from "vitest";

import type { RecordedCall } from "./agw.client.fixture.js";
import {
  AGW_TEST_URL,
  config,
  MAPPING_OK,
  POLL_COMPLETED,
  scriptedFetch,
  step,
  SUBMIT_OK,
  urlOf,
} from "./agw.client.fixture.js";
import type { AgwConfig } from "./agw.client.js";
import { evaluateWithAgw } from "./agw.client.js";

// Spec "AGW error classification": the code follows the HTTP status alone.
describe("evaluateWithAgw: status classification", () => {
  it("401 on submit → agw-auth without a retry", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch([step(401, {})], calls);
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-auth" });
    expect(calls).toHaveLength(1);
  });

  it("403 on mapping → agw-auth", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [SUBMIT_OK, POLL_COMPLETED, step(403, {})],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-auth" });
  });

  it("429 after the retry budget → agw-rate-limited", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch([step(429, {}), step(429, {})], calls);
    await expect(
      evaluateWithAgw("t", config({ maxRetries: 1 }), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-rate-limited" });
    expect(calls).toHaveLength(2);
  });

  it.each([400, 413])(
    "%i on submit → agw-submit-rejected without a retry or a body read",
    async (status) => {
      const rejection = new Response(
        JSON.stringify({ status, message: "the service refused the text" }),
        { status },
      );
      const calls: RecordedCall[] = [];
      const fetchImpl: typeof fetch = (url, init) => {
        calls.push({ url: urlOf(url), init: init ?? {} });
        return Promise.resolve(rejection);
      };
      await expect(
        evaluateWithAgw("t", config(), fetchImpl),
      ).rejects.toMatchObject({ code: "agw-submit-rejected" });
      expect(calls).toHaveLength(1);
      expect(rejection.bodyUsed).toBe(false);
    },
  );

  it.each([400, 404])(
    "%i on poll keeps the step code agw-poll-http",
    async (status) => {
      const calls: RecordedCall[] = [];
      const fetchImpl = scriptedFetch([SUBMIT_OK, step(status, {})], calls);
      await expect(
        evaluateWithAgw("t", config(), fetchImpl),
      ).rejects.toMatchObject({ code: "agw-poll-http" });
    },
  );

  it.each([
    "PENDING_VERIFICATION",
    "VERIFICATION_IN_PROGRESS",
    "REJECTED",
    "VERIFICATION_FAILED",
  ])(
    "%s on poll → agw-verification-required with no further request",
    async (status) => {
      const calls: RecordedCall[] = [];
      const fetchImpl = scriptedFetch(
        [
          SUBMIT_OK,
          step(200, { status: "CREATED" }),
          step(200, { status }),
          POLL_COMPLETED,
          MAPPING_OK,
        ],
        calls,
      );
      await expect(
        evaluateWithAgw("t", config(), fetchImpl),
      ).rejects.toMatchObject({ code: "agw-verification-required" });
      expect(calls).toHaveLength(3);
    },
  );

  it("the submit leaves the verification mode to the service", async () => {
    const calls: RecordedCall[] = [];
    await evaluateWithAgw(
      "t",
      config(),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, MAPPING_OK], calls),
    );
    const raw = calls[0]?.init.body;
    if (typeof raw !== "string")
      throw new TypeError("submit body must be text");
    const body = JSON.parse(raw) as { readonly options: unknown };
    expect(body.options).toEqual({ returnAnonymizedMapping: true });
  });

  it("the deadline during 5xx retries → agw-deadline", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [step(503, {}), step(503, {}), step(503, {}), step(503, {})],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config({ deadlineMs: 100 }), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    expect(calls).toHaveLength(1);
  });
});

describe("evaluateWithAgw: config validation (no network)", () => {
  const MAX_TIMER_MS = 2_147_483_647;

  it.each([
    ["empty", ""],
    ["blank", " ".repeat(3)],
  ])("%s userId → agw-missing-user-id", async (_name, userId) => {
    const calls: RecordedCall[] = [];
    await expect(
      evaluateWithAgw("t", config({ userId }), scriptedFetch([], calls)),
    ).rejects.toMatchObject({ code: "agw-missing-user-id" });
    expect(calls).toHaveLength(0);
  });

  it("a non-object config → agw-invalid-config", async () => {
    const calls: RecordedCall[] = [];
    await expect(
      evaluateWithAgw(
        "t",
        null as unknown as AgwConfig,
        scriptedFetch([], calls),
      ),
    ).rejects.toMatchObject({ code: "agw-invalid-config" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["deadlineMs = 0", { deadlineMs: 0 }],
    ["deadlineMs < 0", { deadlineMs: -1 }],
    ["deadlineMs = NaN", { deadlineMs: Number.NaN }],
    ["deadlineMs = Infinity", { deadlineMs: Number.POSITIVE_INFINITY }],
    ["deadlineMs above the timer limit", { deadlineMs: MAX_TIMER_MS + 1 }],
    ["maxPolls = 0", { maxPolls: 0 }],
    ["maxPolls < 0", { maxPolls: -3 }],
    ["maxPolls fractional", { maxPolls: 1.5 }],
    ["maxPolls = NaN", { maxPolls: Number.NaN }],
    ["pollIntervalMs < 0", { pollIntervalMs: -1 }],
    ["pollIntervalMs = NaN", { pollIntervalMs: Number.NaN }],
    ["pollIntervalMs = Infinity", { pollIntervalMs: Number.POSITIVE_INFINITY }],
    [
      "pollIntervalMs above the timer limit",
      { pollIntervalMs: MAX_TIMER_MS + 1 },
    ],
  ] as const)("%s → agw-invalid-config without network", async (_name, bad) => {
    const calls: RecordedCall[] = [];
    await expect(
      evaluateWithAgw("t", config(bad), scriptedFetch([], calls)),
    ).rejects.toMatchObject({ code: "agw-invalid-config" });
    expect(calls).toHaveLength(0);
  });

  it("accepts the inclusive bounds: pollIntervalMs 0, maxPolls 1, deadlineMs at the timer limit", async () => {
    const calls: RecordedCall[] = [];
    const result = await evaluateWithAgw(
      "t",
      config({ pollIntervalMs: 0, maxPolls: 1, deadlineMs: MAX_TIMER_MS }),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, MAPPING_OK], calls),
    );
    expect(result.status).toBe("COMPLETED");
    expect(calls).toHaveLength(3);
  });
});

describe("evaluateWithAgw: base URL normalization", () => {
  it("a non-string baseUrl → agw-invalid-base-url without network", async () => {
    const calls: RecordedCall[] = [];
    await expect(
      evaluateWithAgw(
        "t",
        config({ baseUrl: 42 as unknown as string }),
        scriptedFetch([], calls),
      ),
    ).rejects.toMatchObject({ code: "agw-invalid-base-url" });
    expect(calls).toHaveLength(0);
  });

  it("a single trailing slash is trimmed: requests go to the clean production URL", async () => {
    const calls: RecordedCall[] = [];
    await evaluateWithAgw(
      "t",
      config({ baseUrl: `${AGW_TEST_URL}/` }),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, MAPPING_OK], calls),
    );
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.url.startsWith(`${AGW_TEST_URL}/`)).toBe(true);
      expect(call.url).not.toContain(`${AGW_TEST_URL}//`);
    }
  });

  it("only one trailing slash is trimmed: a double slash is rejected", async () => {
    await expect(
      evaluateWithAgw(
        "t",
        config({ baseUrl: `${AGW_TEST_URL}//` }),
        scriptedFetch([], []),
      ),
    ).rejects.toMatchObject({ code: "agw-invalid-base-url" });
  });
});

// The caller's stop signal (scan stop) joins the internal deadline; these
// cases abort while the request or the poll sleep is pending, not mid-body.
describe("evaluateWithAgw: caller stop signal", () => {
  /** fetch that never answers; rejects on the signal it was given. */
  const hangingFetch =
    (seen: AbortSignal[]): typeof fetch =>
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal === undefined || signal === null) {
          reject(new Error("fetch called without a signal"));
          return;
        }
        seen.push(signal);
        signal.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      });

  it("a pre-aborted signal → agw-deadline, and the fetch sees an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen: AbortSignal[] = [];
    await expect(
      evaluateWithAgw(
        "t",
        config({ deadlineMs: 60_000 }),
        hangingFetch(seen),
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    expect(seen.every((signal) => signal.aborted)).toBe(true);
  });

  it("an abort while the submit request is pending → agw-deadline, reaching the wire signal", async () => {
    const controller = new AbortController();
    const seen: AbortSignal[] = [];
    const result = evaluateWithAgw(
      "t",
      config({ deadlineMs: 60_000 }),
      hangingFetch(seen),
      controller.signal,
    );
    // The request is in flight (the fetch has captured its signal).
    expect(seen).toHaveLength(1);
    expect(seen[0]?.aborted).toBe(false);
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "agw-deadline" });
    expect(seen[0]?.aborted).toBe(true);
  });

  it("an abort during the poll interval sleep → agw-deadline, no further requests", async () => {
    const controller = new AbortController();
    const calls: RecordedCall[] = [];
    const POLL_RUNNING = step(200, { status: "PROCESSING" });
    const script = scriptedFetch([SUBMIT_OK, POLL_RUNNING], calls);
    const fetchImpl: typeof fetch = async (url, init) => {
      const response = await script(url, init);
      if (calls.length === 2) {
        // The first poll is answered; the client now sleeps 60 s.
        setTimeout(() => controller.abort(), 5);
      }
      return response;
    };
    const started = Date.now();
    await expect(
      evaluateWithAgw(
        "t",
        config({ pollIntervalMs: 60_000, deadlineMs: 120_000 }),
        fetchImpl,
        controller.signal,
      ),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    expect(calls).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("without a caller signal the internal deadline alone governs", async () => {
    await expect(
      evaluateWithAgw("t", config({ deadlineMs: 20 }), hangingFetch([])),
    ).rejects.toMatchObject({ code: "agw-deadline" });
  });
});

describe("evaluateWithAgw: unexpected non-AGW failures", () => {
  it("a fetch that throws synchronously → agw-fetch-failed", async () => {
    const fetchImpl: typeof fetch = () => {
      throw new TypeError("boom");
    };
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-fetch-failed" });
  });

  it("a synchronous throw after the caller aborted → agw-deadline", async () => {
    const controller = new AbortController();
    const fetchImpl: typeof fetch = () => {
      controller.abort();
      throw new TypeError("boom");
    };
    await expect(
      evaluateWithAgw("t", config(), fetchImpl, controller.signal),
    ).rejects.toMatchObject({ code: "agw-deadline" });
  });
});
