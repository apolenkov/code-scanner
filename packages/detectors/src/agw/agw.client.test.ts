import { describe, expect, it } from "vitest";

import type { AgwConfig } from "./agw.client.js";
import { evaluateWithAgw, validateAgwBaseUrl } from "./agw.client.js";

const AGW_TEST_URL = "https://agw.example.invalid/v1";

const config = (overrides: Partial<AgwConfig> = {}): AgwConfig => ({
  baseUrl: AGW_TEST_URL,
  apiKey: "test-key",
  userId: "test-user",
  deadlineMs: 10_000,
  pollIntervalMs: 1,
  maxPolls: 5,
  ...overrides,
});

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit;
}

interface Step {
  readonly status: number;
  readonly body: unknown;
}

const step = (status: number, body: unknown): Step => ({ status, body });

const urlOf = (url: Parameters<typeof fetch>[0] | URL): string =>
  typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

/** Fake fetch driven by a scenario: each call → a fresh Response from a step. */
const scriptedFetch =
  (script: readonly Step[], calls: RecordedCall[]): typeof fetch =>
  (url: Parameters<typeof fetch>[0] | URL, init?: RequestInit) => {
    calls.push({ url: urlOf(url), init: init ?? {} });
    const next = script[calls.length - 1];
    if (next === undefined) {
      return Promise.reject(new Error("script exhausted"));
    }
    return Promise.resolve(
      new Response(JSON.stringify(next.body), { status: next.status }),
    );
  };

const SUBMIT_OK = step(202, {
  status: "CREATED",
  threadId: "t-1",
  taskId: "k-1",
});
const POLL_COMPLETED = step(200, {
  status: "COMPLETED",
  anonymizedText: "Привет {{PERSON:1}}, код {{CODE:1}}",
  // scores:null + summary:[] + file:null — a valid COMPLETED (observed
  // production behavior), not malformed; the full cycle below covers it.
  detectedEntitiesSummary: [],
  scores: null,
  file: null,
});
const MAPPING_OK = step(200, {
  text: [
    { original: "Иван Петров", placeholder: "{{PERSON:1}}", type: "PERSON" },
    { original: "x1y2", placeholder: "{{CODE:1}}", type: "CUSTOM" },
  ],
  file: null,
});

describe("evaluateWithAgw: full cycle", () => {
  it("submit→poll→mapping returns entities with type", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [SUBMIT_OK, POLL_COMPLETED, MAPPING_OK],
      calls,
    );
    const result = await evaluateWithAgw(
      "Привет Иван Петров",
      config(),
      fetchImpl,
    );
    expect(result.entities).toHaveLength(2);
    expect(result.entities[0]).toEqual({
      original: "Иван Петров",
      placeholder: "{{PERSON:1}}",
      type: "PERSON",
    });
    expect(calls).toHaveLength(3);
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.redirect).toBe("error");
    expect(String(calls[1]?.url)).toContain("threadId=t-1");
    expect(String(calls[2]?.url)).toContain("/threads/t-1/mapping");
  });

  it("poll CREATED→COMPLETED — several polls", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [
        SUBMIT_OK,
        step(200, { status: "CREATED" }),
        step(200, { status: "PROCESSING" }),
        POLL_COMPLETED,
        MAPPING_OK,
      ],
      calls,
    );
    const result = await evaluateWithAgw("t", config(), fetchImpl);
    expect(result.status).toBe("COMPLETED");
    expect(calls).toHaveLength(5);
  });

  it("doc-v1.0 naming: PENDING submit + polls", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [
        step(202, { status: "PENDING", threadId: "t-1", taskId: "k-1" }),
        step(200, { status: "PENDING" }),
        POLL_COMPLETED,
        MAPPING_OK,
      ],
      calls,
    );
    const result = await evaluateWithAgw("t", config(), fetchImpl);
    expect(result.status).toBe("COMPLETED");
    expect(calls).toHaveLength(4);
  });

  it("repeated placeholders are not overwritten", async () => {
    const mapping = step(200, {
      text: [
        { original: "А", placeholder: "{{P:1}}", type: "PERSON" },
        { original: "Б", placeholder: "{{P:1}}", type: "PHONE" },
      ],
    });
    const calls: RecordedCall[] = [];
    const result = await evaluateWithAgw(
      "t",
      config(),
      scriptedFetch([SUBMIT_OK, POLL_COMPLETED, mapping], calls),
    );
    expect(result.entities).toHaveLength(2);
  });
});

describe("evaluateWithAgw: errors", () => {
  it("submit non-202 → agw-submit-http", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch([step(404, {})], calls);
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({
      code: "agw-submit-http",
    });
  });

  it("poll FAILED → agw-poll-failed", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [SUBMIT_OK, step(200, { status: "FAILED" })],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({
      code: "agw-poll-failed",
    });
  });

  it("poll-exhausted on endless CREATED", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [
        SUBMIT_OK,
        step(200, { status: "CREATED" }),
        step(200, { status: "CREATED" }),
      ],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config({ maxPolls: 2 }), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-poll-exhausted" });
  });

  it("429 → retry with backoff, then success", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [step(429, {}), SUBMIT_OK, POLL_COMPLETED, MAPPING_OK],
      calls,
    );
    const result = await evaluateWithAgw("t", config(), fetchImpl);
    expect(result.status).toBe("COMPLETED");
    expect(calls.length).toBeGreaterThanOrEqual(4);
  });

  it("5xx exhausts retries → agw-server-error", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [step(500, {}), step(502, {}), step(503, {}), step(500, {})],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({
      code: "agw-server-error",
    });
    expect(calls).toHaveLength(4);
  });

  it("transport failure (no response) → retry within the same budget", async () => {
    const calls: RecordedCall[] = [];
    const steps = [SUBMIT_OK, POLL_COMPLETED, MAPPING_OK];
    const fetchImpl: typeof fetch = (url, init) => {
      calls.push({ url: urlOf(url), init: init ?? {} });
      if (calls.length === 1) {
        return Promise.reject(new TypeError("connect ECONNRESET"));
      }
      const next = steps[calls.length - 2];
      if (next === undefined) {
        return Promise.reject(new Error("script exhausted"));
      }
      return Promise.resolve(
        new Response(JSON.stringify(next.body), { status: next.status }),
      );
    };
    const result = await evaluateWithAgw("t", config(), fetchImpl);
    expect(result.status).toBe("COMPLETED");
    expect(calls.length).toBeGreaterThanOrEqual(4);
  });

  it("transport failures exhaust retries → agw-fetch-failed", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl: typeof fetch = (url, init) => {
      calls.push({ url: urlOf(url), init: init ?? {} });
      return Promise.reject(new TypeError("connect ECONNRESET"));
    };
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-fetch-failed" });
    expect(calls).toHaveLength(4);
  });

  it("unknown poll status → agw-poll-unknown-status", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [SUBMIT_OK, step(200, { status: "WEIRD" })],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({
      code: "agw-poll-unknown-status",
    });
  });

  it("mapping non-200 → agw-mapping-http", async () => {
    const calls: RecordedCall[] = [];
    const fetchImpl = scriptedFetch(
      [SUBMIT_OK, POLL_COMPLETED, step(404, {})],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config(), fetchImpl),
    ).rejects.toMatchObject({
      code: "agw-mapping-http",
    });
  });

  it("response body over the byte cap → agw-response-overflow", async () => {
    const calls: RecordedCall[] = [];
    const hugeMapping = step(200, {
      text: [
        {
          original: "x".repeat(4096),
          placeholder: "{{P:1}}",
          type: "PERSON",
        },
      ],
    });
    const fetchImpl = scriptedFetch(
      [SUBMIT_OK, POLL_COMPLETED, hugeMapping],
      calls,
    );
    await expect(
      evaluateWithAgw("t", config({ maxResponseBytes: 1024 }), fetchImpl),
    ).rejects.toMatchObject({ code: "agw-response-overflow" });
  });

  it("empty apiKey → agw-missing-api-key without network", async () => {
    const calls: RecordedCall[] = [];
    await expect(
      evaluateWithAgw("t", config({ apiKey: "" }), scriptedFetch([], calls)),
    ).rejects.toMatchObject({ code: "agw-missing-api-key" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    "",
    "http://agw.example.invalid/v1",
    "ftp://agw.example.invalid/v1",
    "https://user:pw@agw.example.invalid/v1",
    "https://agw.example.invalid/v1?x=1",
    "https://agw.example.invalid/v1#frag",
    "not a url",
  ])(
    "unusable baseUrl %j → agw-invalid-base-url without network",
    async (baseUrl) => {
      const calls: RecordedCall[] = [];
      await expect(
        evaluateWithAgw("t", config({ baseUrl }), scriptedFetch([], calls)),
      ).rejects.toMatchObject({ code: "agw-invalid-base-url" });
      expect(calls).toHaveLength(0);
    },
  );

  it("validateAgwBaseUrl accepts https and loopback http only", () => {
    expect(validateAgwBaseUrl("https://agw.example.invalid/v1/")).toBe(
      "https://agw.example.invalid/v1",
    );
    expect(validateAgwBaseUrl("http://127.0.0.1:8080/v1")).toBe(
      "http://127.0.0.1:8080/v1",
    );
    expect(validateAgwBaseUrl(undefined)).toBeUndefined();
    expect(
      validateAgwBaseUrl("https://agw.example.invalid/v1#"),
    ).toBeUndefined();
    expect(
      validateAgwBaseUrl("https://agw.example.invalid/v1?"),
    ).toBeUndefined();
  });

  it("caller abort mid-body unwinds a hung read → agw-deadline (CS-AUD-39)", async () => {
    const controller = new AbortController();
    const pulls = { count: 0 };
    const body = new ReadableStream<Uint8Array>({
      pull(streamController) {
        pulls.count += 1;
        if (pulls.count === 1) {
          streamController.enqueue(
            new TextEncoder().encode('{"status":"CREATED"'),
          );
          return;
        }
        // First chunk consumed; the tail hangs — only the caller's
        // abort must unwind the pending read. A pending pull promise
        // stalls the stream without spinning; the abort runs in the
        // promise executor (synchronous on construction).
        return new Promise<void>(() => {
          controller.abort();
        });
      },
    });
    const calls: RecordedCall[] = [];
    const fetchImpl: typeof fetch = (url, init) => {
      calls.push({ url: urlOf(url), init: init ?? {} });
      return Promise.resolve(new Response(body, { status: 202 }));
    };
    await expect(
      evaluateWithAgw("t", config(), fetchImpl, controller.signal),
    ).rejects.toMatchObject({ code: "agw-deadline" });
    // The hung submit body unwound — no poll request followed it.
    expect(calls).toHaveLength(1);
    expect(pulls.count).toBeLessThanOrEqual(2);
  });
});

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
