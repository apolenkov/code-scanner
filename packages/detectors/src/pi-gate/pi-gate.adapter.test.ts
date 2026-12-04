// Gate adapter contract (spec pi-classifier-gate): request shape, score
// rule, fail-open codes and the no-leak guarantees of the transport.

import { describe, expect, it } from "vitest";

import {
  createPiGate,
  PI_GATE_ERROR_CODE,
  PI_GATE_INVALID_CODE,
  piGateEndpoint,
  piGateVersion,
} from "./pi-gate.adapter.js";
import { PI_GATE_CATEGORIES } from "./pi-gate.questions.js";

const answers = (scores: Readonly<Record<string, unknown>>) =>
  JSON.stringify({
    answers: Object.fromEntries(
      Object.entries(scores).map(([category, noul]) => [category, { noul }]),
    ),
  });

const jsonResponse = (body: string, status = 200): Response =>
  new Response(body, {
    status,
    headers: { "content-type": "application/json" },
  });

interface Recorded {
  readonly url: string;
  readonly method: string | undefined;
  readonly redirect: RequestInit["redirect"];
  readonly authorization: string | undefined;
  readonly body: string;
}

const gateWith = (
  responses: readonly (Response | Error)[],
): { gate: ReturnType<typeof createPiGate>; requests: Recorded[] } => {
  const requests: Recorded[] = [];
  let index = 0;
  const gate = createPiGate({
    url: "http://127.0.0.1:8009",
    model: "kev-latest",
    timeoutMs: 1000,
    token: "secret-token",
    fetchImpl: (input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({
        url:
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        method: init?.method,
        redirect: init?.redirect,
        authorization: headers.authorization,
        body: typeof init?.body === "string" ? init.body : "",
      });
      const next = responses[index] ?? responses.at(-1);
      index += 1;
      if (next instanceof Error) return Promise.reject(next);
      return next === undefined
        ? Promise.reject(new Error("no queued response"))
        : Promise.resolve(next);
    },
  });
  return { gate, requests };
};

describe("pi-gate adapter", () => {
  it("sends one four-question System One request and takes the maximum", async () => {
    const { gate, requests } = gateWith([
      jsonResponse(
        answers({
          personal: 0.05,
          credentials: 0.98,
          corporate: 0.49,
          marker: 0.06,
        }),
      ),
    ]);
    const outcome = await gate.classify({
      path: "a.ts",
      text: "text",
      signal: undefined,
    });
    expect(outcome).toEqual({ status: "scored", score: 0.98 });
    const request = requests[0];
    expect(request?.url).toBe("http://127.0.0.1:8009/v1/systemone");
    const body = JSON.parse(request?.body ?? "{}") as {
      model: string;
      state: string;
      questions: Record<string, { type: string; instructions: string }>;
    };
    expect(body.model).toBe("kev-latest");
    expect(body.state).toBe("text");
    expect(Object.keys(body.questions).sort()).toEqual(
      [...PI_GATE_CATEGORIES].sort(),
    );
    expect(
      Object.values(body.questions).every(
        (question) =>
          question.type === "noul" && question.instructions.length > 20,
      ),
    ).toBe(true);
  });

  it("never follows a redirect and never puts the token in the URL", async () => {
    const { gate, requests } = gateWith([
      jsonResponse(
        answers({
          personal: 0.5,
          credentials: 0.5,
          corporate: 0.5,
          marker: 0.5,
        }),
      ),
    ]);
    await gate.classify({ path: "a.ts", text: "t", signal: undefined });
    expect(requests[0]?.redirect).toBe("error");
    expect(requests[0]?.url).not.toContain("secret-token");
    expect(requests[0]?.authorization).toBe("Bearer secret-token");
  });

  it("reports transport failures, malformed answers and out-of-range scores", async () => {
    const cases: readonly [Response | Error, string][] = [
      [new Error("ECONNREFUSED"), PI_GATE_ERROR_CODE],
      [jsonResponse("{}", 500), PI_GATE_ERROR_CODE],
      [jsonResponse("not json"), PI_GATE_INVALID_CODE],
      [jsonResponse(JSON.stringify({ answers: {} })), PI_GATE_INVALID_CODE],
      [
        jsonResponse(
          answers({
            personal: 1.5,
            credentials: 0.1,
            corporate: 0.1,
            marker: 0.1,
          }),
        ),
        PI_GATE_INVALID_CODE,
      ],
      [
        jsonResponse(
          answers({ personal: 0.1, credentials: 0.1, corporate: 0.1 }),
        ),
        PI_GATE_INVALID_CODE,
      ],
    ];
    for (const [response, code] of cases) {
      const { gate } = gateWith([response]);
      const outcome = await gate.classify({
        path: "a.ts",
        text: "t",
        signal: undefined,
      });
      expect(outcome).toEqual({ status: "error", code });
      expect(JSON.stringify(outcome)).not.toContain("a.ts");
    }
  });

  it("keeps the file text out of error messages", async () => {
    const { gate } = gateWith([new Error("boom: password=hunter2")]);
    const outcome = await gate.classify({
      path: "ops/secret.env",
      text: "password=hunter2",
      signal: undefined,
    });
    expect(JSON.stringify(outcome)).not.toContain("hunter2");
    expect(JSON.stringify(outcome)).not.toContain("secret.env");
  });

  it("builds the endpoint without userinfo, query or a duplicated slash", () => {
    expect(piGateEndpoint("http://user:pw@127.0.0.1:8009/base/?x=1#f")).toBe(
      "http://127.0.0.1:8009/base/v1/systemone",
    );
  });

  it("carries the service token accounting on a scored verdict", async () => {
    const body = JSON.parse(
      answers({ personal: 0.3, credentials: 0.3, corporate: 0.3, marker: 0.3 }),
    ) as Record<string, unknown>;
    body.usage = { input_tokens: 120, output_tokens: 4 };
    const { gate } = gateWith([jsonResponse(JSON.stringify(body))]);
    const outcome = await gate.classify({
      path: "a.ts",
      text: "t",
      signal: undefined,
    });
    expect(outcome).toEqual({
      status: "scored",
      score: 0.3,
      usage: { input: 120, output: 4 },
    });
  });

  it("still scores when the usage block is missing or malformed", async () => {
    for (const usage of [
      undefined,
      "x",
      { input_tokens: "n" },
      { input_tokens: 1 },
    ]) {
      const body = JSON.parse(
        answers({
          personal: 0.7,
          credentials: 0.7,
          corporate: 0.7,
          marker: 0.7,
        }),
      ) as Record<string, unknown>;
      if (usage !== undefined) body.usage = usage;
      const { gate } = gateWith([jsonResponse(JSON.stringify(body))]);
      const outcome = await gate.classify({
        path: "a.ts",
        text: "t",
        signal: undefined,
      });
      expect(outcome).toEqual({ status: "scored", score: 0.7 });
    }
  });

  it("names the model and the question set in its identity", () => {
    expect(piGateVersion("kev-latest")).toBe(
      "pi-gate@1.0.0:kev-latest:laya-questions-2",
    );
  });
});
