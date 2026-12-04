import { describe, expect, it } from "vitest";

import {
  callDirectBatch,
  probeKev,
  skillBodyOf,
  splitByGate,
} from "./direct-llm.js";

const deps = (fetchImpl: typeof fetch, key = "k-test") => ({
  skillBody: "skill",
  env: { LLM_API_KEY: key, LLM_MODEL: "model-a" },
  fetchImpl,
});

const reply = (content: string, finish = "stop", status = 200): Response =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: finish }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
    { status },
  );

describe("callDirectBatch", () => {
  it("parses a valid batch answer and reports usage", async () => {
    const out = await callDirectBatch(
      ["a", "b"],
      deps(() =>
        Promise.resolve(
          reply(
            '{"files":[{"file":1,"findings":[]},{"file":2,"findings":[]}]}',
          ),
        ),
      ),
    );
    expect(out).toMatchObject({ ok: true, usage: { input: 10, output: 5 } });
  });

  it("maps every LLM failure to a closed code, never to a clean verdict", async () => {
    const down = (): Promise<Response> =>
      Promise.reject(new Error("secret-k-test"));
    expect(await callDirectBatch(["a"], deps(down))).toEqual({
      ok: false,
      code: "direct-transport",
    });
    expect(
      await callDirectBatch(
        ["a"],
        deps(() => Promise.resolve(reply("", "stop", 503))),
      ),
    ).toEqual({ ok: false, code: "direct-http" });
    expect(
      await callDirectBatch(
        ["a"],
        deps(() => Promise.resolve(reply("{", "length"))),
      ),
    ).toMatchObject({ ok: false, code: "direct-stop" });
    expect(
      await callDirectBatch(
        ["a"],
        deps(() => Promise.resolve(reply("not json"))),
      ),
    ).toMatchObject({ ok: false, code: "direct-verdict-invalid" });
  });

  it("needs the key from the environment and sends it only as a header", async () => {
    expect(
      await callDirectBatch(
        ["a"],
        deps(() => Promise.resolve(reply("")), ""),
      ),
    ).toEqual({ ok: false, code: "direct-no-key" });
    let seen: RequestInit | undefined;
    await callDirectBatch(
      ["a"],
      deps((_url, init) => {
        seen = init;
        return Promise.resolve(reply("x"));
      }),
    );
    expect(seen?.body as string).not.toContain("k-test");
    expect((seen?.headers as Record<string, string>).authorization).toBe(
      "Bearer k-test",
    );
  });

  it("requires the operator's model before sending an HTTP request", async () => {
    const fetchImpl = () => Promise.reject(new Error("unexpected request"));
    const options = deps(fetchImpl);
    expect(
      await callDirectBatch(["a"], {
        ...options,
        env: { LLM_API_KEY: "k-test" },
      }),
    ).toEqual({ ok: false, code: "direct-no-model" });
  });
});

describe("Kev gate", () => {
  it("probe is false when Kev is unreachable or answers non-2xx", async () => {
    expect(
      await probeKev("http://x", () => Promise.reject(new Error("refused"))),
    ).toBe(false);
    expect(
      await probeKev("http://x", () =>
        Promise.resolve(new Response("", { status: 500 })),
      ),
    ).toBe(false);
    expect(
      await probeKev("http://x", () => Promise.resolve(new Response("{}"))),
    ).toBe(true);
  });

  it("skips only scored files below the threshold; unscored fail open", () => {
    const split = splitByGate(
      ["a", "b", "c"],
      new Map([
        ["a", 0.1],
        ["b", 0.5],
      ]),
      0.2,
    );
    expect(split).toEqual({ pass: ["b", "c"], skipped: ["a"], failOpen: 1 });
  });

  it("Kev down: no scores at all, every file goes to the model", () => {
    expect(splitByGate(["a", "b"], undefined, 0.2)).toEqual({
      pass: ["a", "b"],
      skipped: [],
      failOpen: 2,
    });
  });
});

describe("skillBodyOf", () => {
  it("cuts the frontmatter", () => {
    expect(skillBodyOf("---\nname: x\n---\n# body\n")).toBe("# body");
  });
});
