import { describe, expect, it, vi } from "vitest";

import {
  AGW_TEST_URL,
  callLog,
  config,
  MAPPING_OK,
  POLL_COMPLETED,
  scriptedFetch,
  step,
  SUBMIT_OK,
} from "./agw.client.fixture.js";
import type { AgwConfig } from "./agw.client.js";
import { evaluateWithAgw } from "./agw.client.js";

const auth401Test = (): void => {
  it("401 on submit → agw-auth without a retry", async () => {
    const calls = callLog();
    const fetchImpl = scriptedFetch([step(401, {})], calls);
    await expect(evaluateWithAgw("t", config(), fetchImpl)).rejects.toMatchObject({
      code: "agw-auth",
    });
    expect(calls.calls).toHaveLength(1);
  });
};

const auth403Test = (): void => {
  it("403 on mapping → agw-auth", async () => {
    const calls = callLog();
    const fetchImpl = scriptedFetch([SUBMIT_OK, POLL_COMPLETED, step(403, {})], calls);
    await expect(evaluateWithAgw("t", config(), fetchImpl)).rejects.toMatchObject({
      code: "agw-auth",
    });
  });
};

const rateLimitedTest = (): void => {
  it("429 after the retry budget → agw-rate-limited", async () => {
    const calls = callLog();
    const fetchImpl = scriptedFetch([step(429, {}), step(429, {})], calls);
    await expect(evaluateWithAgw("t", config({ maxRetries: 1 }), fetchImpl)).rejects.toMatchObject({
      code: "agw-rate-limited",
    });
    expect(calls.calls).toHaveLength(2);
  });
};

const rejectedStatusTest = (): void => {
  it.each([400, 413])(
    "%i on submit → agw-submit-rejected without a retry or a body read",
    async (status) => {
      const rejection = new Response(
        JSON.stringify({ status, message: "the service refused the text" }),
        { status },
      );
      const calls = callLog();
      const fetchImpl: typeof fetch = (url, init) => {
        calls.record(url, init);
        return Promise.resolve(rejection);
      };
      await expect(evaluateWithAgw("t", config(), fetchImpl)).rejects.toMatchObject({
        code: "agw-submit-rejected",
      });
      expect(calls.calls).toHaveLength(1);
      expect(rejection.bodyUsed).toBe(false);
    },
  );
};

const pollStatusTest = (): void => {
  it.each([400, 404])("%i on poll keeps the step code agw-poll-http", async (status) => {
    const calls = callLog();
    const fetchImpl = scriptedFetch([SUBMIT_OK, step(status, {})], calls);
    await expect(evaluateWithAgw("t", config(), fetchImpl)).rejects.toMatchObject({
      code: "agw-poll-http",
    });
  });
};

const verificationTest = (): void => {
  it.each(["PENDING_VERIFICATION", "VERIFICATION_IN_PROGRESS", "REJECTED", "VERIFICATION_FAILED"])(
    "%s on poll → agw-verification-required with no further request",
    async (status) => {
      const calls = callLog();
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
      await expect(evaluateWithAgw("t", config(), fetchImpl)).rejects.toMatchObject({
        code: "agw-verification-required",
      });
      expect(calls.calls).toHaveLength(3);
    },
  );
};

const verificationModeTest = (): void => {
  it("the submit leaves the verification mode to the service", async () => {
    const calls = callLog();
    await evaluateWithAgw(
      "t",
      config(),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, MAPPING_OK], calls),
    );
    const raw = calls.calls[0]?.init.body;
    if (typeof raw !== "string") throw new TypeError("submit body must be text");
    const body = JSON.parse(raw) as { readonly options: unknown };
    expect(body.options).toEqual({ returnAnonymizedMapping: true });
  });
};

const deadlineRetryTest = (): void => {
  it("the deadline during 5xx retries → agw-deadline", async () => {
    const calls = callLog();
    const fetchImpl = scriptedFetch(
      [step(503, {}), step(503, {}), step(503, {}), step(503, {})],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config({ deadlineMs: 100 }), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    expect(calls.calls).toHaveLength(1);
  });
};

describe("evaluateWithAgw: status classification", () => {
  auth401Test();
  auth403Test();
  rateLimitedTest();
  rejectedStatusTest();
  pollStatusTest();
  verificationTest();
  verificationModeTest();
  deadlineRetryTest();
});

const MAX_TIMER_MS = 2_147_483_647;

const blankUserIdTest = (): void => {
  it.each([
    ["empty", ""],
    ["blank", " ".repeat(3)],
  ])("%s userId → agw-missing-user-id", async (_name, userId) => {
    const calls = callLog();
    await expect(
      evaluateWithAgw("t", config({ userId }), scriptedFetch([], calls)),
    ).rejects.toMatchObject({ code: "agw-missing-user-id" });
    expect(calls.calls).toHaveLength(0);
  });
};

const nonObjectConfigTest = (): void => {
  it("a non-object config → agw-invalid-config", async () => {
    const calls = callLog();
    await expect(
      evaluateWithAgw("t", null as unknown as AgwConfig, scriptedFetch([], calls)),
    ).rejects.toMatchObject({ code: "agw-invalid-config" });
    expect(calls.calls).toHaveLength(0);
  });
};

const INVALID_CONFIG_CASES = [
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
  ["pollIntervalMs above the timer limit", { pollIntervalMs: MAX_TIMER_MS + 1 }],
] as const;

const invalidConfigTest = (): void => {
  it.each(INVALID_CONFIG_CASES)("%s → agw-invalid-config without network", async (_name, bad) => {
    const calls = callLog();
    await expect(evaluateWithAgw("t", config(bad), scriptedFetch([], calls))).rejects.toMatchObject(
      { code: "agw-invalid-config" },
    );
    expect(calls.calls).toHaveLength(0);
  });
};

const validBoundsTest = (): void => {
  it("accepts the inclusive bounds: pollIntervalMs 0, maxPolls 1, deadlineMs at the timer limit", async () => {
    const calls = callLog();
    const result = await evaluateWithAgw(
      "t",
      config({ pollIntervalMs: 0, maxPolls: 1, deadlineMs: MAX_TIMER_MS }),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, MAPPING_OK], calls),
    );
    expect(result.status).toBe("COMPLETED");
    expect(calls.calls).toHaveLength(3);
  });
};

describe("evaluateWithAgw: config validation (no network)", () => {
  blankUserIdTest();
  nonObjectConfigTest();
  invalidConfigTest();
  validBoundsTest();
});

const nonStringBaseUrlTest = (): void => {
  it("a non-string baseUrl → agw-invalid-base-url without network", async () => {
    const calls = callLog();
    await expect(
      evaluateWithAgw("t", config({ baseUrl: 42 as unknown as string }), scriptedFetch([], calls)),
    ).rejects.toMatchObject({ code: "agw-invalid-base-url" });
    expect(calls.calls).toHaveLength(0);
  });
};

const trailingSlashTest = (): void => {
  it("a single trailing slash is trimmed: requests go to the clean production URL", async () => {
    const calls = callLog();
    await evaluateWithAgw(
      "t",
      config({ baseUrl: `${AGW_TEST_URL}/` }),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, MAPPING_OK], calls),
    );
    expect(calls.calls).toHaveLength(3);
    calls.calls.forEach((call) => {
      expect(call.url.startsWith(`${AGW_TEST_URL}/`)).toBe(true);
      expect(call.url).not.toContain(`${AGW_TEST_URL}//`);
    });
  });
};

const doubleSlashTest = (): void => {
  it("only one trailing slash is trimmed: a double slash is rejected", async () => {
    await expect(
      evaluateWithAgw("t", config({ baseUrl: `${AGW_TEST_URL}//` }), scriptedFetch([])),
    ).rejects.toMatchObject({ code: "agw-invalid-base-url" });
  });
};

describe("evaluateWithAgw: base URL normalization", () => {
  nonStringBaseUrlTest();
  trailingSlashTest();
  doubleSlashTest();
});

/** fetch that never answers; rejects on the signal it was given. */
const hangingFetch =
  (seen: (signal: AbortSignal) => void): typeof fetch =>
  (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === undefined || signal === null) {
        reject(new Error("fetch called without a signal"));
        return;
      }
      seen(signal);
      signal.addEventListener(
        "abort",
        () => {
          reject(new Error("aborted"));
        },
        {
          once: true,
        },
      );
    });

const preAbortedTest = (): void => {
  it("a pre-aborted signal → agw-deadline, and the fetch sees an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const seen = vi.fn<(signal: AbortSignal) => void>();
    await expect(
      evaluateWithAgw(
        "t",
        config({ deadlineMs: 60_000, signal: controller.signal }),
        hangingFetch(seen),
      ),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    expect(seen.mock.calls.every(([signal]) => signal.aborted)).toBe(true);
  });
};

const abortPendingTest = (): void => {
  it("an abort while the submit request is pending → agw-deadline, reaching the wire signal", async () => {
    const controller = new AbortController();
    const seen = vi.fn<(signal: AbortSignal) => void>();
    const result = evaluateWithAgw(
      "t",
      config({ deadlineMs: 60_000, signal: controller.signal }),
      hangingFetch(seen),
    );
    // The request is in flight (the fetch has captured its signal).
    expect(seen).toHaveBeenCalledTimes(1);
    const first = seen.mock.calls[0]?.[0];
    expect(first?.aborted).toBe(false);
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "agw-deadline" });
    expect(first?.aborted).toBe(true);
  });
};

const abortDuringSleepTest = (): void => {
  it("an abort during the poll interval sleep → agw-deadline, no further requests", async () => {
    const controller = new AbortController();
    const calls = callLog();
    const POLL_RUNNING = step(200, { status: "PROCESSING" });
    const script = scriptedFetch([SUBMIT_OK, POLL_RUNNING], calls);
    const fetchImpl: typeof fetch = async (url, init) => {
      const response = await script(url, init);
      if (calls.calls.length === 2) {
        // The first poll is answered; the client now sleeps 60 s.
        setTimeout(() => {
          controller.abort();
        }, 5);
      }
      return response;
    };
    const started = Date.now();
    await expect(
      evaluateWithAgw(
        "t",
        config({ pollIntervalMs: 60_000, deadlineMs: 120_000, signal: controller.signal }),
        fetchImpl,
      ),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    expect(calls.calls).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(10_000);
  });
};

const internalDeadlineTest = (): void => {
  it("without a caller signal the internal deadline alone governs", async () => {
    await expect(
      evaluateWithAgw(
        "t",
        config({ deadlineMs: 20 }),
        hangingFetch(() => undefined),
      ),
    ).rejects.toMatchObject({ code: "agw-deadline" });
  });
};

describe("evaluateWithAgw: caller stop signal", () => {
  preAbortedTest();
  abortPendingTest();
  abortDuringSleepTest();
  internalDeadlineTest();
});

const syncThrowTest = (): void => {
  it("a fetch that throws synchronously → agw-fetch-failed", async () => {
    const fetchImpl: typeof fetch = () => {
      throw new TypeError("boom");
    };
    await expect(evaluateWithAgw("t", config(), fetchImpl)).rejects.toMatchObject({
      code: "agw-fetch-failed",
    });
  });
};

const syncThrowAfterAbortTest = (): void => {
  it("a synchronous throw after the caller aborted → agw-deadline", async () => {
    const controller = new AbortController();
    const fetchImpl: typeof fetch = () => {
      controller.abort();
      throw new TypeError("boom");
    };
    await expect(
      evaluateWithAgw("t", config({ signal: controller.signal }), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-deadline" });
  });
};

describe("evaluateWithAgw: unexpected non-AGW failures", () => {
  syncThrowTest();
  syncThrowAfterAbortTest();
});
