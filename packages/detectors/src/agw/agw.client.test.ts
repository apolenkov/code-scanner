import { describe, expect, it } from "vitest";

import type { RecordedCall } from "./agw.client.fixture.js";
import {
  config,
  MAPPING_OK,
  POLL_COMPLETED,
  scriptedFetch,
  step,
  SUBMIT_OK,
  urlOf,
} from "./agw.client.fixture.js";
import { evaluateWithAgw, validateAgwBaseUrl } from "./agw.client.js";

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

  it("caller abort mid-body unwinds a hung read → agw-deadline", async () => {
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
