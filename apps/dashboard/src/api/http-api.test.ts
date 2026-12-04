import { describe, expect, it, vi } from "vitest";

import { makeFinding } from "../test-utils/fixtures.js";
import { ApiError, createHttpApi } from "./http-api.js";
import type { AddStreamRequest, ScanListPage } from "./types.js";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

const makeFetch = (body: unknown, status = 200) =>
  vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(body, status));

const requestUrl = (input: RequestInfo | URL | undefined): URL => {
  if (typeof input === "string") {
    return new URL(input, "http://x");
  }
  if (input instanceof URL) {
    return input;
  }
  if (input instanceof Request) {
    return new URL(input.url);
  }
  throw new Error("expected a request URL");
};

const jsonBody = (body: BodyInit | null | undefined): string => {
  if (typeof body === "string") {
    return body;
  }
  throw new Error("expected a JSON string body");
};

describe("createHttpApi", () => {
  it("GETs scans with limit/offset/repo query", async () => {
    const page: ScanListPage = { scans: [], total: 0 };
    const fetchMock = makeFetch(page);
    const api = createHttpApi(fetchMock);
    const result = await api.listScans({ limit: 50, offset: 50, repo: "erp" });
    expect(result).toEqual(page);
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.pathname).toBe("/api/scans");
    expect(url.searchParams.get("limit")).toBe("50");
    expect(url.searchParams.get("offset")).toBe("50");
    expect(url.searchParams.get("repo")).toBe("erp");
  });

  it("omits absent query parameters", async () => {
    const fetchMock = makeFetch({ scans: [], total: 0 });
    const api = createHttpApi(fetchMock);
    await api.listScans({});
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.search).not.toContain("repo=");
    expect(url.search).not.toContain("limit=");
  });

  it("sends the CSRF header and JSON content type on mutations", async () => {
    const fetchMock = makeFetch({ id: "scan-1" }, 201);
    const api = createHttpApi(fetchMock);
    await api.createScan({
      targetDir: "/repo",
      streams: ["oss"],
    });
    const init = fetchMock.mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("x-codescan-request")).toBe("1");
    expect(headers.get("content-type")).toBe("application/json");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(jsonBody(init?.body))).toEqual({
      targetDir: "/repo",
      streams: ["oss"],
    });
  });

  it("does not send the custom header on GET", async () => {
    const fetchMock = makeFetch({ ok: true });
    const api = createHttpApi(fetchMock);
    await api.health();
    const init = fetchMock.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).has("x-codescan-request")).toBe(false);
  });

  it("throws ApiError with the envelope code on 409", async () => {
    const fetchMock = makeFetch(
      {
        error: {
          code: "head-drift",
          message: "HEAD moved",
          details: { headThen: "a", headNow: "b", filesChanged: 3 },
        },
      },
      409,
    );
    const api = createHttpApi(fetchMock);
    const failure = await api
      .addStream("s1", { detectorId: "agw" })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    const apiError = failure as ApiError;
    expect(apiError.code).toBe("head-drift");
    expect(apiError.status).toBe(409);
    expect(apiError.details).toMatchObject({ headNow: "b" });
  });

  it("tells the user to reopen the terminal link on an unauthorized 403", async () => {
    const api = createHttpApi(
      makeFetch(
        {
          error: {
            code: "unauthorized",
            message: "missing or invalid UI token",
          },
        },
        403,
      ),
    );
    await expect(api.scan("x")).rejects.toMatchObject({
      code: "unauthorized",
      message: expect.stringMatching(
        /link printed.*code-scanner ui/i,
      ) as unknown,
    });
  });

  it("throws ApiError with a generic code on non-envelope errors", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("nope", { status: 500 }));
    const api = createHttpApi(fetchMock);
    await expect(api.scan("x")).rejects.toMatchObject({
      name: "ApiError",
      status: 500,
    });
  });

  it("strips undefined fields from mutation bodies", async () => {
    const fetchMock = makeFetch({ jobId: 7 }, 202);
    const api = createHttpApi(fetchMock);
    const request = {
      detectorId: "agw",
      ossTools: undefined,
    } as unknown as AddStreamRequest;
    await api.addStream("s1", request);
    expect(jsonBody(fetchMock.mock.calls[0]?.[1]?.body)).toBe(
      '{"detectorId":"agw"}',
    );
  });

  it("rejects a scan list whose rows are not summaries", async () => {
    const api = createHttpApi(makeFetch({ scans: [{ id: 7 }], total: 1 }));
    await expect(api.listScans({})).rejects.toMatchObject({
      name: "ApiError",
      code: "invalid-response",
    });
  });

  it("rejects a scan detail that misses required fields", async () => {
    const api = createHttpApi(makeFetch({ id: "s1", status: "done" }));
    await expect(api.scan("s1")).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a findings page whose items are not findings", async () => {
    const api = createHttpApi(makeFetch({ items: [{ id: "f1" }], total: 1 }));
    await expect(api.findings("s1", {})).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a files page whose rows are not file rows", async () => {
    const api = createHttpApi(makeFetch({ items: [{ path: 9 }], total: 1 }));
    await expect(api.files("s1", {})).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a malformed stream-options payload", async () => {
    const api = createHttpApi(makeFetch({ options: [{ label: "x" }] }));
    await expect(api.streams()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a stream option whose preflight flag is a string", async () => {
    const api = createHttpApi(
      makeFetch({
        options: [
          {
            id: "oss",
            label: "oss",
            kind: "detector",
            preflight: { ok: "false" },
          },
        ],
      }),
    );
    await expect(api.streams()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a stream option whose toolPreflight entry is malformed", async () => {
    const api = createHttpApi(
      makeFetch({
        options: [
          {
            id: "oss",
            label: "oss",
            kind: "detector",
            tools: ["fio"],
            toolPreflight: { fio: { ok: "false" } },
          },
        ],
      }),
    );
    await expect(api.streams()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a stream option whose preflight reason is not a string", async () => {
    const api = createHttpApi(
      makeFetch({
        options: [
          {
            id: "oss",
            label: "oss",
            kind: "detector",
            preflight: { ok: false, reason: 42 },
          },
        ],
      }),
    );
    await expect(api.streams()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("accepts stream options with boolean preflight verdicts", async () => {
    const options = [
      {
        id: "oss",
        label: "oss",
        kind: "detector",
        tools: ["fio", "gitleaks"],
        preflight: { ok: false, reason: "config missing" },
        toolPreflight: { fio: { ok: true }, gitleaks: { ok: false } },
      },
      { id: "agw", label: "agw", kind: "detector" },
    ];
    const api = createHttpApi(makeFetch({ options }));
    await expect(api.streams()).resolves.toEqual({ options });
  });

  it("accepts live state, checkedAt and gate", async () => {
    const body = {
      options: [
        {
          id: "agw",
          label: "agw",
          kind: "detector",
          preflight: {
            ok: false,
            state: "unavailable",
            reason: "AGW rejected the credentials",
            checkedAt: 1_728_000_000,
          },
        },
      ],
      gate: { state: "running", reason: "gate answered" },
    };
    const api = createHttpApi(makeFetch(body));
    await expect(api.streams()).resolves.toEqual(body);
  });

  it("rejects an unknown check state", async () => {
    const api = createHttpApi(
      makeFetch({
        options: [
          {
            id: "agw",
            label: "agw",
            kind: "detector",
            preflight: { ok: true, state: "maybe" },
          },
        ],
      }),
    );
    await expect(api.streams()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a malformed gate", async () => {
    const api = createHttpApi(
      makeFetch({
        options: [],
        gate: { state: "running" },
      }),
    );
    await expect(api.streams()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("requests fresh=1 for a re-check", async () => {
    const fetchMock = makeFetch({ options: [] });
    const api = createHttpApi(fetchMock);
    await api.streams(true);
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.pathname).toBe("/api/streams");
    expect(url.searchParams.get("check")).toBe("1");
    expect(url.searchParams.get("fresh")).toBe("1");
  });

  it("marks the probing read with X-Codescan-Request: 1", async () => {
    const fetchMock = makeFetch({ options: [] });
    await createHttpApi(fetchMock).streams();
    const init = fetchMock.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
  });

  it("rejects a finding whose span is not an ordered 1-based range", async () => {
    const malformed = [
      {},
      { startLine: 0, endLine: 3 },
      { startLine: 1.5, endLine: 3 },
      { startLine: 5, endLine: 3 },
      { startLine: 2, endLine: "4" },
    ];
    for (const span of malformed) {
      const api = createHttpApi(
        makeFetch({ items: [{ ...makeFinding(), span }], total: 1 }),
      );
      await expect(api.findings("s1", {})).rejects.toMatchObject({
        code: "invalid-response",
      });
    }
  });

  it("accepts a finding with a valid span or none", async () => {
    const spanned = createHttpApi(
      makeFetch({
        items: [{ ...makeFinding(), span: { startLine: 2, endLine: 2 } }],
        total: 1,
      }),
    );
    await expect(spanned.findings("s1", {})).resolves.toMatchObject({
      total: 1,
    });
    const fileLevel = createHttpApi(
      makeFetch({ items: [makeFinding()], total: 1 }),
    );
    await expect(fileLevel.findings("s1", {})).resolves.toMatchObject({
      total: 1,
    });
  });

  it("rejects a drift payload with wrong field types", async () => {
    const api = createHttpApi(
      makeFetch({
        headThen: null,
        headNow: null,
        filesAdded: "3",
        filesRemoved: 0,
        filesModified: 0,
      }),
    );
    await expect(api.drift("s1")).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects mutation acknowledgements that miss their payload", async () => {
    const created = createHttpApi(makeFetch({}, 201));
    await expect(
      created.createScan({
        targetDir: "/repo",
        streams: [],
      }),
    ).rejects.toMatchObject({ code: "invalid-response" });
    const stopped = createHttpApi(makeFetch({ status: "stopped" }, 202));
    await expect(stopped.stopScan("s1")).rejects.toMatchObject({
      code: "invalid-response",
    });
    const streamed = createHttpApi(makeFetch({ job: "s1-agw" }, 202));
    await expect(
      streamed.addStream("s1", { detectorId: "agw" }),
    ).rejects.toMatchObject({ code: "invalid-response" });
    const exported = createHttpApi(makeFetch({ files: ["a.md"] }, 201));
    await expect(exported.exportReport("s1", "/out")).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("rejects a health payload without the ok flag", async () => {
    const api = createHttpApi(makeFetch({}));
    await expect(api.health()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });
});

describe("createHttpApi transport errors", () => {
  it("maps a rejected fetch to the API error type", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("fetch failed"));
    const api = createHttpApi(fetchMock);

    // A transport failure has no HTTP status: callers must still get one
    // error shape instead of a raw TypeError.
    await expect(api.health()).rejects.toMatchObject({
      name: "ApiError",
      code: "network-error",
      status: 0,
    });
  });

  it("encodes an id interpolated into the request path", async () => {
    const fetchMock = makeFetch({ scans: [], total: 0 });
    const api = createHttpApi(fetchMock);
    // The payload shape is not the point here: the request path is, so a
    // decode mismatch is expected and ignored.
    await api.scan("a/b?c").catch(() => undefined);

    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.pathname).toBe("/api/scans/a%2Fb%3Fc");
  });
});

describe("createHttpApi planned", () => {
  it("GETs planned paths for a scan", async () => {
    const fetchMock = makeFetch({ paths: ["src/a.ts"], truncated: false });
    const api = createHttpApi(fetchMock);
    await expect(api.planned("s1")).resolves.toEqual({
      paths: ["src/a.ts"],
      truncated: false,
    });
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.pathname).toBe("/api/scans/s1/planned");
  });

  it("returns null when the server has no planned endpoint", async () => {
    const fetchMock = makeFetch(
      { error: { code: "not-found", message: "nope" } },
      404,
    );
    const api = createHttpApi(fetchMock);
    await expect(api.planned("s1")).resolves.toBeNull();
  });

  it("rejects a malformed planned payload", async () => {
    const fetchMock = makeFetch({ paths: "src/a.ts" });
    const api = createHttpApi(fetchMock);
    await expect(api.planned("s1")).rejects.toMatchObject({
      name: "ApiError",
      code: "invalid-response",
    });
  });
});

describe("createHttpApi context", () => {
  const contextBody = {
    hit: { start: 430, end: 436 },
    hitLine: 433,
    fileSha: "b".repeat(64),
    lines: [{ n: 433, text: "line", truncated: false }],
  };

  it("GETs the context window with the request marker header", async () => {
    const fetchMock = makeFetch(contextBody);
    const api = createHttpApi(fetchMock);
    await expect(api.context("s1", "docs/CONTEXT.md", 433, 3)).resolves.toEqual(
      contextBody,
    );
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    const url = requestUrl(input);
    expect(url.pathname).toBe("/api/scans/s1/context");
    expect(url.searchParams.get("path")).toBe("docs/CONTEXT.md");
    expect(url.searchParams.get("line")).toBe("433");
    expect(url.searchParams.get("radius")).toBe("3");
    const headers = new Headers(init?.headers);
    expect(headers.get("x-codescan-request")).toBe("1");
    expect(init?.method ?? "GET").toBe("GET");
  });

  it("omits the default radius from the query", async () => {
    const fetchMock = makeFetch(contextBody);
    const api = createHttpApi(fetchMock);
    await api.context("s1", "docs/CONTEXT.md", 433);
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.searchParams.has("radius")).toBe(false);
  });

  it("keeps the envelope code for a refused context", async () => {
    const api = createHttpApi(
      makeFetch(
        { error: { code: "context-refused", message: "refused" } },
        422,
      ),
    );
    await expect(api.context("s1", "id_rsa", 1)).rejects.toMatchObject({
      name: "ApiError",
      code: "context-refused",
      status: 422,
    });
  });

  it("reads the context flag from health", async () => {
    const api = createHttpApi(makeFetch({ ok: true, context: false }));
    await expect(api.health()).resolves.toEqual({
      ok: true,
      context: false,
    });
  });
});

describe("createHttpApi folder browser", () => {
  it("GETs the home listing without parameters", async () => {
    const listing = { path: "/home/op", parent: null, entries: [] };
    const fetchMock = makeFetch(listing);
    const api = createHttpApi(fetchMock);
    await expect(api.fs()).resolves.toEqual(listing);
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.pathname).toBe("/api/fs");
    expect(url.search).toBe("");
  });

  it("GETs a subdirectory with the hidden flag", async () => {
    const listing = { path: "/home/op", parent: null, entries: [] };
    const fetchMock = makeFetch(listing);
    const api = createHttpApi(fetchMock);
    await api.fs("/home/op/work", true);
    const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
    expect(url.pathname).toBe("/api/fs");
    expect(url.searchParams.get("path")).toBe("/home/op/work");
    expect(url.searchParams.get("hidden")).toBe("1");
  });

  it("rejects a listing with file metadata", async () => {
    const api = createHttpApi(
      makeFetch({
        path: "/home/op",
        parent: null,
        entries: [{ name: "x", path: "/home/op/x", isGit: false, size: 1 }],
      }),
    );
    await expect(api.fs()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("keeps the outside-home envelope code", async () => {
    const api = createHttpApi(
      makeFetch(
        { error: { code: "outside-home", message: "outside home" } },
        403,
      ),
    );
    await expect(api.fs("/etc")).rejects.toMatchObject({
      name: "ApiError",
      code: "outside-home",
      status: 403,
    });
  });

  it("keeps the not-directory envelope code", async () => {
    const api = createHttpApi(
      makeFetch(
        { error: { code: "not-directory", message: "no such directory" } },
        404,
      ),
    );
    await expect(api.fs("/home/op/missing")).rejects.toMatchObject({
      name: "ApiError",
      code: "not-directory",
      status: 404,
    });
  });
});

describe("createHttpApi queue", () => {
  const snapshot = { items: [], active: null };

  it("GETs the queue snapshot", async () => {
    const fetchMock = makeFetch(snapshot);
    const api = createHttpApi(fetchMock);
    await expect(api.queue()).resolves.toEqual(snapshot);
    expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe(
      "/api/queue",
    );
  });

  it("returns an empty snapshot when the server has no queue", async () => {
    const fetchMock = makeFetch(
      { error: { code: "not-found", message: "nope" } },
      404,
    );
    const api = createHttpApi(fetchMock);
    await expect(api.queue()).resolves.toEqual({ items: [], active: null });
  });

  it("GETs one ticket by id", async () => {
    const ticket = { state: "queued", position: 1 };
    const fetchMock = makeFetch(ticket);
    const api = createHttpApi(fetchMock);
    await expect(api.queueTicket("t1")).resolves.toEqual(ticket);
    expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe(
      "/api/queue/t1",
    );
  });

  it("encodes a ticket id interpolated into the path", async () => {
    const fetchMock = makeFetch({ state: "cancelled" });
    const api = createHttpApi(fetchMock);
    await api.queueTicket("a/b?c");
    expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe(
      "/api/queue/a%2Fb%3Fc",
    );
  });

  it("POSTs the cancel route with the CSRF header and accepts {}", async () => {
    const fetchMock = makeFetch({});
    const api = createHttpApi(fetchMock);
    await expect(api.cancelQueued("t1")).resolves.toBeUndefined();
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl(input).pathname).toBe("/api/queue/t1/cancel");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
  });

  it("keeps the not-queued envelope code on a repeated cancel", async () => {
    const api = createHttpApi(
      makeFetch(
        { error: { code: "not-queued", message: "already started" } },
        409,
      ),
    );
    await expect(api.cancelQueued("t1")).rejects.toMatchObject({
      code: "not-queued",
      status: 409,
    });
  });

  it("accepts a 202 queued answer from createScan", async () => {
    const fetchMock = makeFetch(
      { ticketId: "t1", queued: true, position: 2 },
      202,
    );
    const api = createHttpApi(fetchMock);
    await expect(
      api.createScan({ targetDir: "/repo", streams: ["oss"] }),
    ).resolves.toEqual({ ticketId: "t1", queued: true, position: 2 });
  });

  it("still accepts a 201 immediate answer from createScan", async () => {
    const fetchMock = makeFetch({ id: "s1" }, 201);
    const api = createHttpApi(fetchMock);
    await expect(
      api.createScan({ targetDir: "/repo", streams: ["oss"] }),
    ).resolves.toEqual({ id: "s1" });
  });
});

describe("createHttpApi gate control", () => {
  it("POSTs skip with the CSRF header and reads {skipped}", async () => {
    const fetchMock = makeFetch({ skipped: "agw" });
    const api = createHttpApi(fetchMock);
    await expect(api.skipStream("s1", "agw")).resolves.toEqual({
      skipped: "agw",
    });
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl(input).pathname).toBe("/api/scans/s1/streams/agw/skip");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
  });

  it("POSTs retry and reads {jobId}", async () => {
    const fetchMock = makeFetch({ jobId: 7 }, 202);
    const api = createHttpApi(fetchMock);
    await expect(api.retryStream("s1", "agw")).resolves.toEqual({ jobId: 7 });
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl(input).pathname).toBe("/api/scans/s1/streams/agw/retry");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
  });

  it("POSTs finish-skipped and reads {jobId}", async () => {
    const fetchMock = makeFetch({ jobId: 9 }, 202);
    const api = createHttpApi(fetchMock);
    await expect(api.finishSkipped("s1")).resolves.toEqual({ jobId: 9 });
    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(requestUrl(input).pathname).toBe("/api/scans/s1/finish-skipped");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
  });

  it("encodes the stream segment interpolated into the path", async () => {
    const fetchMock = makeFetch({ skipped: "agw" });
    const api = createHttpApi(fetchMock);
    await api.skipStream("s1", "a/b?c").catch(() => undefined);
    expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe(
      "/api/scans/s1/streams/a%2Fb%3Fc/skip",
    );
  });

  it("rejects malformed gate acknowledgements", async () => {
    const skipped = createHttpApi(makeFetch({ skipped: 7 }));
    await expect(skipped.skipStream("s1", "agw")).rejects.toMatchObject({
      code: "invalid-response",
    });
    const retried = createHttpApi(makeFetch({ job: 7 }, 202));
    await expect(retried.retryStream("s1", "agw")).rejects.toMatchObject({
      code: "invalid-response",
    });
    const finished = createHttpApi(makeFetch({}, 202));
    await expect(finished.finishSkipped("s1")).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("keeps the stream-not-skippable envelope code on a repeated skip", async () => {
    const api = createHttpApi(
      makeFetch(
        { error: { code: "stream-not-skippable", message: "already skipped" } },
        409,
      ),
    );
    await expect(api.skipStream("s1", "agw")).rejects.toMatchObject({
      code: "stream-not-skippable",
      status: 409,
    });
  });
});
