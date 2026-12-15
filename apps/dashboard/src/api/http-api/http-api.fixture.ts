import { type Mock, vi } from "vitest";

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export const makeFetch = (body: unknown, status = 200): Mock<typeof fetch> =>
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
