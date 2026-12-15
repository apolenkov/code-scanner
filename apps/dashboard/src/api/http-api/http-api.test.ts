import { describe, expect, it, vi } from "vitest";

import { makeFinding } from "../../test-utils/fixtures.js";
import type { AddStreamRequest, ScanListPage } from "../types.js";
import { makeFetch, requestUrl } from "./http-api.fixture.js";
import { type ApiError, createHttpApi, isApiError } from "./http-api.js";

const testCase1 = async (): Promise<void> => {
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
};

const testCase2 = async (): Promise<void> => {
  const fetchMock = makeFetch({ scans: [], total: 0 });
  const api = createHttpApi(fetchMock);
  await api.listScans({});
  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.search).not.toContain("repo=");
  expect(url.search).not.toContain("limit=");
};

const testCase3 = async (): Promise<void> => {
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
};

const testCase4 = async (): Promise<void> => {
  const fetchMock = makeFetch({ ok: true });
  const api = createHttpApi(fetchMock);
  await api.health();
  const init = fetchMock.mock.calls[0]?.[1];
  expect(new Headers(init?.headers).has("x-codescan-request")).toBe(false);
};

const testCase5 = async (): Promise<void> => {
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
  const failure = await api.addStream("s1", { detectorId: "agw" }).catch((error: unknown) => error);
  expect(isApiError(failure)).toBe(true);
  const apiError = failure as ApiError;
  expect(apiError.code).toBe("head-drift");
  expect(apiError.status).toBe(409);
  expect(apiError.details).toMatchObject({ headNow: "b" });
};

const testCase6 = async (): Promise<void> => {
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
    message: expect.stringMatching(/link printed.*code-scanner ui/i) as unknown,
  });
};

const testCase7 = async (): Promise<void> => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response("nope", { status: 500 }));
  const api = createHttpApi(fetchMock);
  await expect(api.scan("x")).rejects.toMatchObject({
    name: "ApiError",
    status: 500,
  });
};

const testCase8 = async (): Promise<void> => {
  const fetchMock = makeFetch({ jobId: 7 }, 202);
  const api = createHttpApi(fetchMock);
  const request = {
    detectorId: "agw",
    ossTools: undefined,
  } as unknown as AddStreamRequest;
  await api.addStream("s1", request);
  expect(jsonBody(fetchMock.mock.calls[0]?.[1]?.body)).toBe('{"detectorId":"agw"}');
};

const testCase9 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({ scans: [{ id: 7 }], total: 1 }));
  await expect(api.listScans({})).rejects.toMatchObject({
    name: "ApiError",
    code: "invalid-response",
  });
};

const testCase10 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({ id: "s1", status: "done" }));
  await expect(api.scan("s1")).rejects.toMatchObject({
    code: "invalid-response",
  });
};

const testCase11 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({ items: [{ id: "f1" }], total: 1 }));
  await expect(api.findings("s1", {})).rejects.toMatchObject({
    code: "invalid-response",
  });
};

const testCase12 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({ items: [{ path: 9 }], total: 1 }));
  await expect(api.files("s1", {})).rejects.toMatchObject({
    code: "invalid-response",
  });
};

const testCase13 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({ options: [{ label: "x" }] }));
  await expect(api.streams()).rejects.toMatchObject({
    code: "invalid-response",
  });
};

const testCase14 = async (): Promise<void> => {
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
};

const testCase15 = async (): Promise<void> => {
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
};

const testCase16 = async (): Promise<void> => {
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
};

const testCase17 = async (): Promise<void> => {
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
};

const testCase18 = async (): Promise<void> => {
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
  };
  const api = createHttpApi(makeFetch(body));
  await expect(api.streams()).resolves.toEqual(body);
};

const testCase19 = async (): Promise<void> => {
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
};

const testCase20 = async (): Promise<void> => {
  const fetchMock = makeFetch({ options: [] });
  const api = createHttpApi(fetchMock);
  await api.streams(true);
  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.pathname).toBe("/api/streams");
  expect(url.searchParams.get("check")).toBe("1");
  expect(url.searchParams.get("fresh")).toBe("1");
};

const testCase21 = async (): Promise<void> => {
  const fetchMock = makeFetch({ options: [] });
  await createHttpApi(fetchMock).streams();
  const init = fetchMock.mock.calls[0]?.[1];
  expect(new Headers(init?.headers).get("x-codescan-request")).toBe("1");
};

const testCase22 = async (): Promise<void> => {
  const malformed = [
    {},
    { startLine: 0, endLine: 3 },
    { startLine: 1.5, endLine: 3 },
    { startLine: 5, endLine: 3 },
    { startLine: 2, endLine: "4" },
  ];
  await Promise.all(
    malformed.map(async (span) => {
      const api = createHttpApi(makeFetch({ items: [{ ...makeFinding(), span }], total: 1 }));
      await expect(api.findings("s1", {})).rejects.toMatchObject({
        code: "invalid-response",
      });
    }),
  );
};

const testCase23 = async (): Promise<void> => {
  const spanned = createHttpApi(
    makeFetch({
      items: [{ ...makeFinding(), span: { startLine: 2, endLine: 2 } }],
      total: 1,
    }),
  );
  await expect(spanned.findings("s1", {})).resolves.toMatchObject({
    total: 1,
  });
  const fileLevel = createHttpApi(makeFetch({ items: [makeFinding()], total: 1 }));
  await expect(fileLevel.findings("s1", {})).resolves.toMatchObject({
    total: 1,
  });
};

const testCase24 = async (): Promise<void> => {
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
};

const testCase25 = async (): Promise<void> => {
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
  await expect(streamed.addStream("s1", { detectorId: "agw" })).rejects.toMatchObject({
    code: "invalid-response",
  });
  const exported = createHttpApi(makeFetch({ files: ["a.md"] }, 201));
  await expect(exported.exportReport("s1", "/out")).rejects.toMatchObject({
    code: "invalid-response",
  });
};

const testCase26 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({}));
  await expect(api.health()).rejects.toMatchObject({
    code: "invalid-response",
  });
};

const testCase27 = async (): Promise<void> => {
  const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
  const api = createHttpApi(fetchMock);

  // A transport failure has no HTTP status: callers must still get one
  // error shape instead of a raw TypeError.
  await expect(api.health()).rejects.toMatchObject({
    name: "ApiError",
    code: "network-error",
    status: 0,
  });
};

const testCase28 = async (): Promise<void> => {
  const fetchMock = makeFetch({ scans: [], total: 0 });
  const api = createHttpApi(fetchMock);
  // The payload shape is not the point here: the request path is, so a
  // decode mismatch is expected and ignored.
  await api.scan("a/b?c").catch(() => undefined);

  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.pathname).toBe("/api/scans/a%2Fb%3Fc");
};

const testCase29 = async (): Promise<void> => {
  const fetchMock = makeFetch({ paths: ["src/a.ts"], truncated: false });
  const api = createHttpApi(fetchMock);
  await expect(api.planned("s1")).resolves.toEqual({
    paths: ["src/a.ts"],
    truncated: false,
  });
  const url = requestUrl(fetchMock.mock.calls[0]?.[0]);
  expect(url.pathname).toBe("/api/scans/s1/planned");
};

const testCase30 = async (): Promise<void> => {
  const fetchMock = makeFetch({ error: { code: "not-found", message: "nope" } }, 404);
  const api = createHttpApi(fetchMock);
  await expect(api.planned("s1")).resolves.toBeNull();
};

const testCase31 = async (): Promise<void> => {
  const fetchMock = makeFetch({ paths: "src/a.ts" });
  const api = createHttpApi(fetchMock);
  await expect(api.planned("s1")).rejects.toMatchObject({
    name: "ApiError",
    code: "invalid-response",
  });
};

const testCase32 = async (): Promise<void> => {
  const api = createHttpApi(makeFetch({}, 500));
  const failure = await api.health().catch((error: unknown) => error);
  expect(isApiError(failure)).toBe(true);
  const apiError = failure as ApiError;
  expect(apiError.stack).toMatch(/^ApiError: request failed with HTTP 500/);
};

const jsonBody = (body: BodyInit | null | undefined): string => {
  if (typeof body === "string") {
    return body;
  }
  throw new Error("expected a JSON string body");
};

describe("createHttpApi", () => {
  it("GETs scans with limit/offset/repo query", testCase1);

  it("omits absent query parameters", testCase2);

  it("sends the CSRF header and JSON content type on mutations", testCase3);

  it("does not send the custom header on GET", testCase4);

  it("throws ApiError with the envelope code on 409", testCase5);

  it("tells the user to reopen the terminal link on an unauthorized 403", testCase6);

  it("throws ApiError with a generic code on non-envelope errors", testCase7);

  it("strips undefined fields from mutation bodies", testCase8);

  it("rejects a scan list whose rows are not summaries", testCase9);

  it("rejects a scan detail that misses required fields", testCase10);

  it("rejects a findings page whose items are not findings", testCase11);

  it("rejects a files page whose rows are not file rows", testCase12);

  it("rejects a malformed stream-options payload", testCase13);

  it("rejects a stream option whose preflight flag is a string", testCase14);

  it("rejects a stream option whose toolPreflight entry is malformed", testCase15);

  it("rejects a stream option whose preflight reason is not a string", testCase16);

  it("accepts stream options with boolean preflight verdicts", testCase17);

  it("accepts live state and checkedAt", testCase18);

  it("rejects an unknown check state", testCase19);

  it("requests fresh=1 for a re-check", testCase20);

  it("marks the probing read with X-Codescan-Request: 1", testCase21);

  it("rejects a finding whose span is not an ordered 1-based range", testCase22);

  it("accepts a finding with a valid span or none", testCase23);

  it("rejects a drift payload with wrong field types", testCase24);

  it("rejects mutation acknowledgements that miss their payload", testCase25);

  it("rejects a health payload without the ok flag", testCase26);

  it("gives ApiError a real Error stack", testCase32);
});

describe("createHttpApi transport errors", () => {
  it("maps a rejected fetch to the API error type", testCase27);

  it("encodes an id interpolated into the request path", testCase28);
});

describe("createHttpApi planned", () => {
  it("GETs planned paths for a scan", testCase29);

  it("returns null when the server has no planned endpoint", testCase30);

  it("rejects a malformed planned payload", testCase31);
});
