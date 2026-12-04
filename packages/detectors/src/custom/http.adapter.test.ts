import { describe, expect, it, vi } from "vitest";

import type { CustomFetch, CustomHttpOptions } from "./http.adapter.js";
import { runCustomHttp } from "./http.adapter.js";

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

const urlOf = (url: Parameters<typeof fetch>[0] | URL): string =>
  typeof url === "string" ? url : url instanceof URL ? url.href : url.url;

const baseOptions = (
  over: Partial<CustomHttpOptions> = {},
): CustomHttpOptions => ({
  endpoint: "https://extcheck.example/check",
  headers: { "X-Api-Key": "secret" },
  timeoutMs: 1000,
  maxRetries: 0,
  maxResponseBytes: 1024 * 1024,
  ...over,
});

const entities = (list: unknown[]) => ({ entities: list });

const bodyText = (
  body: NonNullable<RequestInit["body"]> | null | undefined,
): string => (typeof body === "string" ? body : "");

describe("runCustomHttp", () => {
  it("POSTs {path, text} with resolved headers → entities", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchImpl = ((
      url: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) => {
      calls.push({ url: urlOf(url), init });
      return Promise.resolve(
        jsonResponse(200, entities([{ type: "PERSON", original: "Иван" }])),
      );
    }) as CustomFetch;
    const result = await runCustomHttp(
      "src/a.ts",
      "Автор Иван",
      baseOptions(),
      fetchImpl,
      new AbortController().signal,
    );
    expect(result.entities).toEqual([{ type: "PERSON", original: "Иван" }]);
    expect(result.invalidEntities).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://extcheck.example/check");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.redirect).toBe("error");
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers["X-Api-Key"]).toBe("secret");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(bodyText(calls[0]?.init?.body))).toEqual({
      path: "src/a.ts",
      text: "Автор Иван",
    });
  });

  it("parses optional start/end positions", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        jsonResponse(
          200,
          entities([{ type: "PERSON", original: "Иван", start: 6, end: 10 }]),
        ),
      )) as CustomFetch;
    const result = await runCustomHttp(
      "a.ts",
      "Автор Иван",
      baseOptions(),
      fetchImpl,
      new AbortController().signal,
    );
    expect(result.entities[0]).toMatchObject({ start: 6, end: 10 });
  });

  it("malformed entities entries are counted, valid ones kept", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        jsonResponse(
          200,
          entities([
            { type: "PERSON", original: "Иван" },
            { type: 42, original: "x" },
            { original: "no type" },
            "garbage",
            { type: "X", original: "y", start: "1" },
          ]),
        ),
      )) as CustomFetch;
    const result = await runCustomHttp(
      "a.ts",
      "x",
      baseOptions(),
      fetchImpl,
      new AbortController().signal,
    );
    expect(result.entities).toEqual([{ type: "PERSON", original: "Иван" }]);
    expect(result.invalidEntities).toBe(4);
  });

  it("non-JSON body → custom-response-malformed", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response("not json", { status: 200 }),
      )) as CustomFetch;
    await expect(
      runCustomHttp(
        "a.ts",
        "x",
        baseOptions(),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-response-malformed" });
  });

  it("missing entities array → custom-response-malformed", async () => {
    for (const body of [{}, { entities: "nope" }, { entities: null }]) {
      const fetchImpl = (() =>
        Promise.resolve(jsonResponse(200, body))) as CustomFetch;
      await expect(
        runCustomHttp(
          "a.ts",
          "x",
          baseOptions(),
          fetchImpl,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: "custom-response-malformed" });
    }
  });

  it.each([403, 429, 503])(
    "terminal HTTP %s cancels its body and reports custom-http-failed",
    async (status) => {
      let cancelled = false;
      const response = new Response(
        new ReadableStream<Uint8Array>({
          cancel: () => {
            cancelled = true;
          },
        }),
        { status },
      );
      const fetchImpl: CustomFetch = () => Promise.resolve(response);
      await expect(
        runCustomHttp(
          "a.ts",
          "x",
          baseOptions(),
          fetchImpl,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: "custom-http-failed" });
      expect(cancelled).toBe(true);
    },
  );

  it("429/5xx are retried with backoff, then succeed", async () => {
    const calls: string[] = [];
    const fetchImpl = ((url: Parameters<typeof fetch>[0] | URL) => {
      calls.push(urlOf(url));
      return Promise.resolve(
        calls.length < 3
          ? jsonResponse(429, {})
          : jsonResponse(200, entities([])),
      );
    }) as CustomFetch;
    const result = await runCustomHttp(
      "a.ts",
      "x",
      baseOptions({ maxRetries: 3 }),
      fetchImpl,
      new AbortController().signal,
    );
    expect(result.entities).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it("retries exhausted → custom-http-failed", async () => {
    const fetchImpl = (() =>
      Promise.resolve(jsonResponse(500, {}))) as CustomFetch;
    await expect(
      runCustomHttp(
        "a.ts",
        "x",
        baseOptions({ maxRetries: 2 }),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
  });

  it("fetch rejection never leaks URL credentials or the cause message", async () => {
    const leaky = "https://user:tok3n@extcheck.example/check?key=abc123";
    const fetchImpl = (() =>
      Promise.reject(new Error(`connect failed ${leaky}`))) as CustomFetch;
    const failure = await runCustomHttp(
      "a.ts",
      "x",
      baseOptions(),
      fetchImpl,
      new AbortController().signal,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "custom-http-failed" });
    expect((failure as Error).message).toBe("custom-http-failed");
  });

  it("body read failure never leaks the cause message", async () => {
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull: (controller) =>
              controller.error(new Error("stream broke user:tok3n@host")),
          }),
          { status: 200 },
        ),
      )) as CustomFetch;
    const failure = await runCustomHttp(
      "a.ts",
      "x",
      baseOptions(),
      fetchImpl,
      new AbortController().signal,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "custom-http-failed" });
    expect((failure as Error).message).not.toContain("tok3n");
  });

  it("deadline timer is unref'd", async () => {
    const realSetTimeout = globalThis.setTimeout;
    let deadline: NodeJS.Timeout | undefined;
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = realSetTimeout(...args);
      if (args[1] === 4321) deadline = timer;
      return timer;
    }) as typeof setTimeout);
    try {
      await runCustomHttp(
        "a.ts",
        "x",
        baseOptions({ timeoutMs: 4321 }),
        () => Promise.resolve(jsonResponse(200, entities([]))),
        new AbortController().signal,
      );
    } finally {
      spy.mockRestore();
    }
    expect(deadline?.hasRef()).toBe(false);
  });

  it("fetch rejection → custom-http-failed", async () => {
    const fetchImpl = (() =>
      Promise.reject(new Error("socket hangup"))) as CustomFetch;
    await expect(
      runCustomHttp(
        "a.ts",
        "x",
        baseOptions(),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
  });

  it("deadline → custom-timeout", async () => {
    const fetchImpl = ((
      _: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as CustomFetch;
    await expect(
      runCustomHttp(
        "a.ts",
        "x",
        baseOptions({ timeoutMs: 20 }),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-timeout" });
  });

  it("external signal abort → custom-timeout", async () => {
    const outer = new AbortController();
    const fetchImpl = ((
      _: Parameters<typeof fetch>[0] | URL,
      init?: RequestInit,
    ) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as CustomFetch;
    const promise = runCustomHttp(
      "a.ts",
      "x",
      baseOptions({ timeoutMs: 10_000 }),
      fetchImpl,
      outer.signal,
    );
    outer.abort();
    await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
  });

  it("response over the byte cap → custom-response-overflow", async () => {
    const big = JSON.stringify(
      entities([{ type: "X", original: "y".repeat(5000) }]),
    );
    const fetchImpl = (() =>
      Promise.resolve(new Response(big, { status: 200 }))) as CustomFetch;
    await expect(
      runCustomHttp(
        "a.ts",
        "x",
        baseOptions({ maxResponseBytes: 64 }),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-response-overflow" });
  });

  it("a Response without a stream body is still size-checked", async () => {
    const big = JSON.stringify(
      entities([{ type: "X", original: "y".repeat(5000) }]),
    );
    const bare = {
      status: 200,
      body: null,
      text: () => Promise.resolve(big),
    };
    const fetchImpl = (() =>
      Promise.resolve(bare as unknown as Response)) as CustomFetch;
    await expect(
      runCustomHttp(
        "a.ts",
        "x",
        baseOptions({ maxResponseBytes: 64 }),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-response-overflow" });
  });
});

describe("runCustomHttp retry hygiene", () => {
  it("cancels the retryable response body before the next attempt", async () => {
    const events: string[] = [];
    const fetchImpl: CustomFetch = () => {
      events.push("fetch");
      return Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            cancel: () => {
              events.push("cancel");
            },
          }),
          { status: 429 },
        ),
      );
    };

    await expect(
      runCustomHttp(
        "src/a.ts",
        "text",
        baseOptions({ maxRetries: 1 }),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
    // The undrained 429 body would otherwise keep its connection busy.
    expect(events).toEqual(["fetch", "cancel", "fetch", "cancel"]);
  });

  it("treats a negative maxRetries as no retries instead of zero attempts", async () => {
    let calls = 0;
    const fetchImpl = (() => {
      calls += 1;
      return Promise.resolve(jsonResponse(500, {}));
    }) as unknown as typeof fetch;

    await expect(
      runCustomHttp(
        "src/a.ts",
        "text",
        baseOptions({ maxRetries: -5 }),
        fetchImpl,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
    expect(calls).toBe(1);
  });
});
