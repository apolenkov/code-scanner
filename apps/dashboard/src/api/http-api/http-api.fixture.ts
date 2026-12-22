import { type Mock, vi } from "vitest";

const HTTP_OK = 200;

const jsonResponse = (body: unknown, status = HTTP_OK): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export const makeFetch = (body: unknown, status = HTTP_OK): Mock<typeof fetch> =>
  vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(body, status));

export const requestUrl = (input: RequestInfo | URL | undefined): URL => {
  if (typeof input === "string") {
    return new URL(input, "https://x");
  }
  if (input instanceof URL) {
    return input;
  }
  if (input instanceof Request) {
    return new URL(input.url);
  }
  throw new Error("expected a request URL");
};
