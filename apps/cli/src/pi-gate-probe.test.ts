import { describe, expect, it } from "vitest";

import { probePiGate } from "./pi-gate-probe.js";

interface Call {
  readonly url: string;
  readonly init?: RequestInit;
}

/** Records calls and answers by path — a 2xx health probe then the
 * model list, or whatever the table says. */
const fetchWith = (
  answers: Readonly<Record<string, { status: number; body?: unknown }>>,
): { calls: Call[]; impl: typeof fetch } => {
  const calls: Call[] = [];
  const impl = ((
    input: string | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    calls.push({ url, ...(init === undefined ? {} : { init }) });
    const found = Object.entries(answers).find(([path]) => url.endsWith(path));
    if (found === undefined) {
      return Promise.reject(new Error("unreachable"));
    }
    const [, answer] = found;
    return Promise.resolve(
      new Response(
        answer.body === undefined ? null : JSON.stringify(answer.body),
        { status: answer.status },
      ),
    );
  }) as typeof fetch;
  return { calls, impl };
};

describe("probePiGate", () => {
  it("is up when /health answers 2xx and still reads the model list", async () => {
    const { calls, impl } = fetchWith({
      "/health": { status: 200, body: { ok: true } },
      "/v1/models": {
        status: 200,
        body: { models: [{ name: "kev-latest", run: "repo@rev1" }] },
      },
    });
    const result = await probePiGate("http://127.0.0.1:8009", {
      fetchImpl: impl,
    });
    expect(result).toEqual({
      status: "up",
      models: [{ name: "kev-latest", run: "repo@rev1" }],
    });
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/health",
      "/v1/models",
    ]);
  });

  it("falls back to /v1/models when /health is not 2xx", async () => {
    const { calls, impl } = fetchWith({
      "/health": { status: 503 },
      "/v1/models": { status: 200, body: { models: [] } },
    });
    const result = await probePiGate("http://127.0.0.1:8009", {
      fetchImpl: impl,
    });
    expect(result.status).toBe("up");
    expect(calls).toHaveLength(2);
  });

  it("is down when both stages fail", async () => {
    const { impl } = fetchWith({
      "/health": { status: 500 },
      "/v1/models": { status: 404 },
    });
    expect(
      (await probePiGate("http://127.0.0.1:8009", { fetchImpl: impl })).status,
    ).toBe("down");
    const unreachable = fetchWith({});
    expect(
      (
        await probePiGate("http://127.0.0.1:8009", {
          fetchImpl: unreachable.impl,
        })
      ).status,
    ).toBe("down");
  });

  it("is up without model cards when /health answers but /v1/models does not", async () => {
    const { impl } = fetchWith({
      "/health": { status: 200 },
      "/v1/models": { status: 500 },
    });
    const result = await probePiGate("http://127.0.0.1:8009", {
      fetchImpl: impl,
    });
    expect(result).toEqual({ status: "up", models: undefined });
  });

  it("sends the bearer token to /v1/models only and never follows redirects", async () => {
    const { calls, impl } = fetchWith({
      "/health": { status: 200 },
      "/v1/models": { status: 200, body: { models: [] } },
    });
    await probePiGate("http://127.0.0.1:8009", {
      token: "secret-token",
      fetchImpl: impl,
    });
    const health = calls.find((call) => call.url.endsWith("/health"));
    const models = calls.find((call) => call.url.endsWith("/v1/models"));
    expect(health?.init?.headers).toBeUndefined();
    expect(models?.init?.headers).toEqual({
      authorization: "Bearer secret-token",
    });
    for (const call of calls) {
      expect(call.init?.redirect).toBe("error");
      expect(call.init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("keeps a base path prefix and strips userinfo, query and fragment", async () => {
    const { calls, impl } = fetchWith({
      "/prefix/health": { status: 200 },
      "/prefix/v1/models": { status: 200, body: { models: [] } },
    });
    await probePiGate("http://user:pw@127.0.0.1:8009/prefix/?q=1#frag", {
      fetchImpl: impl,
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:8009/prefix/health",
      "http://127.0.0.1:8009/prefix/v1/models",
    ]);
  });
});
