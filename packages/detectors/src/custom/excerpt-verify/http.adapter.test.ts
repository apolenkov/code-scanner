import { describe, expect, it, vi } from "vitest";

import type { CustomFetch, CustomHttpOptions, RunCustomHttpRequest } from "./http.adapter.js";
import { runCustomHttp } from "./http.adapter.js";

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

const urlOf = (url: Parameters<typeof fetch>[0] | URL): string => {
  if (typeof url === "string") return url;
  if (url instanceof URL) return url.href;
  return url.url;
};

const baseOptions = (over: Partial<CustomHttpOptions> = {}): CustomHttpOptions => ({
  endpoint: "https://extcheck.example/check",
  headers: { "X-Api-Key": "secret" },
  timeoutMs: 1000,
  maxRetries: 0,
  maxResponseBytes: 1024 * 1024,
  ...over,
});

const entities = (list: unknown[]) => ({ entities: list });

const bodyText = (body: NonNullable<RequestInit["body"]> | null | undefined): string =>
  typeof body === "string" ? body : "";

const request = (
  over: Partial<RunCustomHttpRequest> & { readonly fetchImpl?: CustomFetch } = {},
): RunCustomHttpRequest => ({
  path: "a.ts",
  text: "x",
  options: baseOptions(),
  signal: new AbortController().signal,
  ...over,
});

interface FetchRecorder {
  readonly fetchImpl: CustomFetch;
  readonly calls: readonly { readonly url: string; readonly init: RequestInit | undefined }[];
}

const recordingFetch = (
  respond: (url: string, init: RequestInit | undefined) => Promise<Response>,
): FetchRecorder => {
  const recorder = vi.fn<(url: string, init: RequestInit | undefined) => void>();
  return {
    fetchImpl: (url, init) => {
      const urlText = urlOf(url);
      recorder(urlText, init);
      return respond(urlText, init);
    },
    get calls(): readonly { readonly url: string; readonly init: RequestInit | undefined }[] {
      return recorder.mock.calls.map(([url, init]) => ({ url, init }));
    },
  };
};

const postSuccessTest = (): void => {
  it("POSTs {path, text} with resolved headers → entities", async () => {
    const recorded = recordingFetch(() =>
      Promise.resolve(jsonResponse(200, entities([{ type: "PERSON", original: "Иван" }]))),
    );
    const result = await runCustomHttp(
      request({ path: "src/a.ts", text: "Автор Иван", fetchImpl: recorded.fetchImpl }),
    );
    expect(result.entities).toEqual([{ type: "PERSON", original: "Иван" }]);
    expect(result.invalidEntities).toBe(0);
    expect(recorded.calls).toHaveLength(1);
    expect(recorded.calls[0]?.url).toBe("https://extcheck.example/check");
    expect(recorded.calls[0]?.init?.method).toBe("POST");
    expect(recorded.calls[0]?.init?.redirect).toBe("error");
    const headers = recorded.calls[0]?.init?.headers as Record<string, string>;
    expect(headers["X-Api-Key"]).toBe("secret");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(bodyText(recorded.calls[0]?.init?.body))).toEqual({
      path: "src/a.ts",
      text: "Автор Иван",
    });
  });
};

const positionsTest = (): void => {
  it("parses optional start/end positions", async () => {
    const fetchImpl: CustomFetch = () =>
      Promise.resolve(
        jsonResponse(200, entities([{ type: "PERSON", original: "Иван", start: 6, end: 10 }])),
      );
    const result = await runCustomHttp(request({ path: "a.ts", text: "Автор Иван", fetchImpl }));
    expect(result.entities[0]).toMatchObject({ start: 6, end: 10 });
  });
};

const malformedEntriesTest = (): void => {
  it("malformed entities entries are counted, valid ones kept", async () => {
    const fetchImpl: CustomFetch = () =>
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
      );
    const result = await runCustomHttp(request({ path: "a.ts", text: "x", fetchImpl }));
    expect(result.entities).toEqual([{ type: "PERSON", original: "Иван" }]);
    expect(result.invalidEntities).toBe(4);
  });
};

const nonJsonTest = (): void => {
  it("non-JSON body → custom-response-malformed", async () => {
    const fetchImpl: CustomFetch = () => Promise.resolve(new Response("not json", { status: 200 }));
    await expect(runCustomHttp(request({ path: "a.ts", fetchImpl }))).rejects.toMatchObject({
      code: "custom-response-malformed",
    });
  });
};

const missingEntitiesTest = (): void => {
  it("missing entities array → custom-response-malformed", async () => {
    const bodies = [{}, { entities: "nope" }, { entities: null }];
    await bodies.reduce(
      (previous, body) =>
        previous.then(async () => {
          const fetchImpl: CustomFetch = () => Promise.resolve(jsonResponse(200, body));
          await expect(runCustomHttp(request({ path: "a.ts", fetchImpl }))).rejects.toMatchObject({
            code: "custom-response-malformed",
          });
        }),
      Promise.resolve(),
    );
  });
};

const terminalStatusTest = (): void => {
  it.each([403, 429, 503])(
    "terminal HTTP %s cancels its body and reports custom-http-failed",
    async (status) => {
      const cancel = vi.fn();
      const response = new Response(new ReadableStream<Uint8Array>({ cancel }), { status });
      const fetchImpl: CustomFetch = () => Promise.resolve(response);
      await expect(runCustomHttp(request({ path: "a.ts", fetchImpl }))).rejects.toMatchObject({
        code: "custom-http-failed",
      });
      expect(cancel).toHaveBeenCalled();
    },
  );
};

const retryThenSuccessTest = (): void => {
  it("429/5xx are retried with backoff, then succeed", async () => {
    const recorded = recordingFetch(() =>
      Promise.resolve(
        recorded.calls.length < 3 ? jsonResponse(429, {}) : jsonResponse(200, entities([])),
      ),
    );
    const result = await runCustomHttp(
      request({
        path: "a.ts",
        options: baseOptions({ maxRetries: 3 }),
        fetchImpl: recorded.fetchImpl,
      }),
    );
    expect(result.entities).toEqual([]);
    expect(recorded.calls).toHaveLength(3);
  });
};

const retriesExhaustedTest = (): void => {
  it("retries exhausted → custom-http-failed", async () => {
    const fetchImpl: CustomFetch = () => Promise.resolve(jsonResponse(500, {}));
    await expect(
      runCustomHttp(request({ path: "a.ts", options: baseOptions({ maxRetries: 2 }), fetchImpl })),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
  });
};

const leakyErrorTest = (): void => {
  it("fetch rejection never leaks URL credentials or the cause message", async () => {
    const leaky = "https://user:tok3n@extcheck.example/check?key=abc123";
    const fetchImpl: CustomFetch = () => Promise.reject(new Error(`connect failed ${leaky}`));
    const failure: unknown = await runCustomHttp(request({ path: "a.ts", fetchImpl })).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "custom-http-failed" });
    expect((failure as Error).message).toBe("custom-http-failed");
  });
};

const bodyReadErrorTest = (): void => {
  it("body read failure never leaks the cause message", async () => {
    const fetchImpl: CustomFetch = () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull: (controller) => {
              controller.error(new Error("stream broke user:tok3n@host"));
            },
          }),
          { status: 200 },
        ),
      );
    const failure: unknown = await runCustomHttp(request({ path: "a.ts", fetchImpl })).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ code: "custom-http-failed" });
    expect((failure as Error).message).not.toContain("tok3n");
  });
};

const unrefTest = (): void => {
  it("deadline timer is unref'd", async () => {
    const realSetTimeout = globalThis.setTimeout;
    const timers = vi.fn<(delay: number, timer: NodeJS.Timeout) => void>();
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = realSetTimeout(...args);
      timers(Number(args[1]), timer);
      return timer;
    }) as typeof setTimeout);
    try {
      await runCustomHttp(
        request({
          path: "a.ts",
          options: baseOptions({ timeoutMs: 4321 }),
          fetchImpl: () => Promise.resolve(jsonResponse(200, entities([]))),
        }),
      );
    } finally {
      spy.mockRestore();
    }
    const timer = timers.mock.calls.find(([delay]) => delay === 4321)?.[1];
    expect(timer?.hasRef()).toBe(false);
  });
};

const fetchRejectionTest = (): void => {
  it("fetch rejection → custom-http-failed", async () => {
    const fetchImpl: CustomFetch = () => Promise.reject(new Error("socket hangup"));
    await expect(runCustomHttp(request({ path: "a.ts", fetchImpl }))).rejects.toMatchObject({
      code: "custom-http-failed",
    });
  });
};

const hangingFetch = (init?: RequestInit): Promise<Response> =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      reject(new DOMException("aborted", "AbortError"));
    });
  });

const deadlineTest = (): void => {
  it("deadline → custom-timeout", async () => {
    const fetchImpl: CustomFetch = (_url, init) => hangingFetch(init);
    await expect(
      runCustomHttp(request({ path: "a.ts", options: baseOptions({ timeoutMs: 20 }), fetchImpl })),
    ).rejects.toMatchObject({ code: "custom-timeout" });
  });
};

const externalAbortTest = (): void => {
  it("external signal abort → custom-timeout", async () => {
    const outer = new AbortController();
    const fetchImpl: CustomFetch = (_url, init) => hangingFetch(init);
    const promise = runCustomHttp(
      request({
        path: "a.ts",
        options: baseOptions({ timeoutMs: 10_000 }),
        fetchImpl,
        signal: outer.signal,
      }),
    );
    outer.abort();
    await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
  });
};

const overflowTest = (): void => {
  it("response over the byte cap → custom-response-overflow", async () => {
    const big = JSON.stringify(entities([{ type: "X", original: "y".repeat(5000) }]));
    const fetchImpl: CustomFetch = () => Promise.resolve(new Response(big, { status: 200 }));
    await expect(
      runCustomHttp(
        request({ path: "a.ts", options: baseOptions({ maxResponseBytes: 64 }), fetchImpl }),
      ),
    ).rejects.toMatchObject({ code: "custom-response-overflow" });
  });
};

const noStreamOverflowTest = (): void => {
  it("a Response without a stream body is still size-checked", async () => {
    const big = JSON.stringify(entities([{ type: "X", original: "y".repeat(5000) }]));
    const bare = {
      status: 200,
      body: null,
      text: () => Promise.resolve(big),
    };
    const fetchImpl: CustomFetch = () => Promise.resolve(bare as unknown as Response);
    await expect(
      runCustomHttp(
        request({ path: "a.ts", options: baseOptions({ maxResponseBytes: 64 }), fetchImpl }),
      ),
    ).rejects.toMatchObject({ code: "custom-response-overflow" });
  });
};

describe("runCustomHttp", () => {
  postSuccessTest();
  positionsTest();
  malformedEntriesTest();
  nonJsonTest();
  missingEntitiesTest();
  terminalStatusTest();
  retryThenSuccessTest();
  retriesExhaustedTest();
  leakyErrorTest();
  bodyReadErrorTest();
  unrefTest();
  fetchRejectionTest();
  deadlineTest();
  externalAbortTest();
  overflowTest();
  noStreamOverflowTest();
});

const cancellingFetch =
  (events: (entry: string) => void): CustomFetch =>
  () => {
    events("fetch");
    return Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          cancel: () => {
            events("cancel");
          },
        }),
        { status: 429 },
      ),
    );
  };

const cancelBeforeRetryTest = (): void => {
  it("cancels the retryable response body before the next attempt", async () => {
    const events = vi.fn<(entry: string) => void>();
    const fetchImpl = cancellingFetch((entry) => {
      events(entry);
    });

    await expect(
      runCustomHttp(
        request({
          path: "src/a.ts",
          text: "text",
          options: baseOptions({ maxRetries: 1 }),
          fetchImpl,
        }),
      ),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
    // The undrained 429 body would otherwise keep its connection busy.
    expect(events.mock.calls.map(([entry]) => entry)).toEqual([
      "fetch",
      "cancel",
      "fetch",
      "cancel",
    ]);
  });
};

const negativeRetriesTest = (): void => {
  it("treats a negative maxRetries as no retries instead of zero attempts", async () => {
    const calls = vi.fn();
    const fetchImpl: CustomFetch = () => {
      calls();
      return Promise.resolve(jsonResponse(500, {}));
    };

    await expect(
      runCustomHttp(
        request({
          path: "src/a.ts",
          text: "text",
          options: baseOptions({ maxRetries: -5 }),
          fetchImpl,
        }),
      ),
    ).rejects.toMatchObject({ code: "custom-http-failed" });
    expect(calls).toHaveBeenCalledTimes(1);
  });
};

describe("runCustomHttp retry hygiene", () => {
  cancelBeforeRetryTest();
  negativeRetriesTest();
});
