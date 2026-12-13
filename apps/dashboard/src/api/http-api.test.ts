import { describe, expect, it, vi } from "vitest";

import { makeFinding } from "../test-utils/fixtures.js";
import { makeFetch, requestUrl } from "./http-api.fixture.js";
import { ApiError, createHttpApi } from "./http-api.js";
import type { AddStreamRequest, ScanListPage } from "./types.js";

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

  it("accepts live state and checkedAt", async () => {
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
