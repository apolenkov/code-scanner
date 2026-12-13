import { describe, expect, it } from "vitest";

import { makeFetch, requestUrl } from "./http-api.fixture.js";
import { createHttpApi } from "./http-api.js";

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
