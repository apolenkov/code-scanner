import { describe, expect, it } from "vitest";

import { makeFetch, requestUrl } from "./http-api.fixture.js";
import { createHttpApi } from "./http-api.js";

const testCase12 = async (): Promise<void> => {
  const fetchMock = makeFetch(contextBody);
  const api = createHttpApi(fetchMock);
  await expect(api.context("s1", "docs/CONTEXT.md", { line: 433, radius: 3 })).resolves.toEqual(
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
};

const testCase13 = async (): Promise<void> => {
  const fetchMock = makeFetch(contextBody);
  const api = createHttpApi(fetchMock);
  await api.context("s1", "docs/CONTEXT.md", { line: 433 });
  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.searchParams.has("radius")).toBe(false);
};

const testCase14 = async (): Promise<void> => {
  const api = createHttpApi(
    makeFetch({ error: { code: "context-refused", message: "refused" } }, 422),
  );
  await expect(api.context("s1", "id_rsa", { line: 1 })).rejects.toMatchObject({
    name: "ApiError",
    code: "context-refused",
    status: 422,
  });
};

const testCase15 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({ ok: true, context: false }));
  await expect(api.health()).resolves.toEqual({
    ok: true,
    context: false,
  });
};

const testCase16 = async (): Promise<void> => {
  const fetchMock = makeFetch(snapshot);
  const api = createHttpApi(fetchMock);
  await expect(api.queue()).resolves.toEqual(snapshot);
  expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe("/api/queue");
};

const testCase17 = async (): Promise<void> => {
  const fetchMock = makeFetch({ error: { code: "not-found", message: "nope" } }, 404);
  const api = createHttpApi(fetchMock);
  await expect(api.queue()).resolves.toEqual({ items: [], active: null });
};

const testCase18 = async (): Promise<void> => {
  const ticket = { state: "queued", position: 1 };
  const fetchMock = makeFetch(ticket);
  const api = createHttpApi(fetchMock);
  await expect(api.queueTicket("t1")).resolves.toEqual(ticket);
  expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe("/api/queue/t1");
};

const testCase19 = async (): Promise<void> => {
  const fetchMock = makeFetch({ state: "cancelled" });
  const api = createHttpApi(fetchMock);
  await api.queueTicket("a/b?c");
  expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe("/api/queue/a%2Fb%3Fc");
};

const testCase20 = async (): Promise<void> => {
  const fetchMock = makeFetch({});
  const api = createHttpApi(fetchMock);
  await expect(api.cancelQueued("t1")).resolves.toBeUndefined();
  const [input, init] = fetchMock.mock.calls[0] ?? [];
  expect(requestUrl(input).pathname).toBe("/api/queue/t1/cancel");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
};

const testCase21 = async (): Promise<void> => {
  const api = createHttpApi(
    makeFetch({ error: { code: "not-queued", message: "already started" } }, 409),
  );
  await expect(api.cancelQueued("t1")).rejects.toMatchObject({
    code: "not-queued",
    status: 409,
  });
};

const testCase22 = async (): Promise<void> => {
  const fetchMock = makeFetch({ ticketId: "t1", queued: true, position: 2 }, 202);
  const api = createHttpApi(fetchMock);
  await expect(api.createScan({ targetDir: "/repo", streams: ["oss"] })).resolves.toEqual({
    ticketId: "t1",
    queued: true,
    position: 2,
  });
};

const testCase23 = async (): Promise<void> => {
  const fetchMock = makeFetch({ id: "s1" }, 201);
  const api = createHttpApi(fetchMock);
  await expect(api.createScan({ targetDir: "/repo", streams: ["oss"] })).resolves.toEqual({
    id: "s1",
  });
};

const testCase1 = async (): Promise<void> => {
  const listing = { path: "/home/op", parent: null, entries: [] };
  const fetchMock = makeFetch(listing);
  const api = createHttpApi(fetchMock);
  await expect(api.fs()).resolves.toEqual(listing);
  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.pathname).toBe("/api/fs");
  expect(url.search).toBe("");
};

const testCase2 = async (): Promise<void> => {
  const listing = { path: "/home/op", parent: null, entries: [] };
  const fetchMock = makeFetch(listing);
  const api = createHttpApi(fetchMock);
  await api.fs("/home/op/work", true);
  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.pathname).toBe("/api/fs");
  expect(url.searchParams.get("path")).toBe("/home/op/work");
  expect(url.searchParams.get("hidden")).toBe("1");
};

const testCase3 = async (): Promise<void> => {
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
};

const testCase4 = async (): Promise<void> => {
  const api = createHttpApi(
    makeFetch({ error: { code: "outside-home", message: "outside home" } }, 403),
  );
  await expect(api.fs("/etc")).rejects.toMatchObject({
    name: "ApiError",
    code: "outside-home",
    status: 403,
  });
};

const testCase5 = async (): Promise<void> => {
  const api = createHttpApi(
    makeFetch({ error: { code: "not-directory", message: "no such directory" } }, 404),
  );
  await expect(api.fs("/home/op/missing")).rejects.toMatchObject({
    name: "ApiError",
    code: "not-directory",
    status: 404,
  });
};

const testCase6 = async (): Promise<void> => {
  const fetchMock = makeFetch({ skipped: "agw" });
  const api = createHttpApi(fetchMock);
  await expect(api.skipStream("s1", "agw")).resolves.toEqual({
    skipped: "agw",
  });
  const [input, init] = fetchMock.mock.calls[0] ?? [];
  expect(requestUrl(input).pathname).toBe("/api/scans/s1/streams/agw/skip");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
};

const testCase7 = async (): Promise<void> => {
  const fetchMock = makeFetch({ jobId: 7 }, 202);
  const api = createHttpApi(fetchMock);
  await expect(api.retryStream("s1", "agw")).resolves.toEqual({ jobId: 7 });
  const [input, init] = fetchMock.mock.calls[0] ?? [];
  expect(requestUrl(input).pathname).toBe("/api/scans/s1/streams/agw/retry");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
};

const testCase8 = async (): Promise<void> => {
  const fetchMock = makeFetch({ jobId: 9 }, 202);
  const api = createHttpApi(fetchMock);
  await expect(api.finishSkipped("s1")).resolves.toEqual({ jobId: 9 });
  const [input, init] = fetchMock.mock.calls[0] ?? [];
  expect(requestUrl(input).pathname).toBe("/api/scans/s1/finish-skipped");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
};

const testCase9 = async (): Promise<void> => {
  const fetchMock = makeFetch({ skipped: "agw" });
  const api = createHttpApi(fetchMock);
  await api.skipStream("s1", "a/b?c").catch(() => undefined);
  expect(requestUrl(fetchMock.mock.calls[0]?.[0]).pathname).toBe(
    "/api/scans/s1/streams/a%2Fb%3Fc/skip",
  );
};

const testCase10 = async (): Promise<void> => {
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
};

const testCase11 = async (): Promise<void> => {
  const api = createHttpApi(
    makeFetch({ error: { code: "stream-not-skippable", message: "already skipped" } }, 409),
  );
  await expect(api.skipStream("s1", "agw")).rejects.toMatchObject({
    code: "stream-not-skippable",
    status: 409,
  });
};

const contextBody = {
  hit: { start: 430, end: 436 },
  hitLine: 433,
  fileSha: "b".repeat(64),
  lines: [{ n: 433, text: "line", truncated: false }],
};

describe("createHttpApi context", () => {
  it("GETs the context window with the request marker header", testCase12);

  it("omits the default radius from the query", testCase13);

  it("keeps the envelope code for a refused context", testCase14);

  it("reads the context flag from health", testCase15);
});

describe("createHttpApi folder browser", () => {
  it("GETs the home listing without parameters", testCase1);

  it("GETs a subdirectory with the hidden flag", testCase2);

  it("rejects a listing with file metadata", testCase3);

  it("keeps the outside-home envelope code", testCase4);

  it("keeps the not-directory envelope code", testCase5);
});

const snapshot = { items: [], active: null };

describe("createHttpApi queue", () => {
  it("GETs the queue snapshot", testCase16);

  it("returns an empty snapshot when the server has no queue", testCase17);

  it("GETs one ticket by id", testCase18);

  it("encodes a ticket id interpolated into the path", testCase19);

  it("POSTs the cancel route with the CSRF header and accepts {}", testCase20);

  it("keeps the not-queued envelope code on a repeated cancel", testCase21);

  it("accepts a 202 queued answer from createScan", testCase22);

  it("still accepts a 201 immediate answer from createScan", testCase23);
});

describe("createHttpApi gate control", () => {
  it("POSTs skip with the CSRF header and reads {skipped}", testCase6);

  it("POSTs retry and reads {jobId}", testCase7);

  it("POSTs finish-skipped and reads {jobId}", testCase8);

  it("encodes the stream segment interpolated into the path", testCase9);

  it("rejects malformed gate acknowledgements", testCase10);

  it("keeps the stream-not-skippable envelope code on a repeated skip", testCase11);
});
