import { describe, expect, it, vi } from "vitest";

import {
  detector,
  FakeChild,
  fakeSpawnResponding,
  input,
  item,
  sequenceSpawn,
  verdict,
  verdictJsonl,
} from "./pi.detector.fixture.js";
import type { PiDetectorOptions } from "./pi.detector.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./pi.detector.fs-mock.fixture.js")).mockNodeFsPromises(
    importOriginal,
  ),
);
const good = verdictJsonl(verdict([]));

/** A `stopReason: "error"` message carrying the provider's error text. */
const providerErrorJsonl = (errorMessage: string): string =>
  JSON.stringify({
    type: "message_end",
    message: {
      role: "assistant",
      content: [],
      model: "gateway/model-a",
      usage: { input: 100, output: 20 },
      stopReason: "error",
      errorMessage,
    },
  });
// The LiteLLM/vLLM answer observed on 2026-10-12 for a 155k-token prompt
// (inner JSON escaping dropped — the classifier matches the fixed words).
const CONTEXT_EXCEEDED = `400: {"message":"litellm.ContextWindowExceededError: litellm.BadRequestError: ContextWindowExceededError: Hosted_vllmException - This model's maximum context length is 131072 tokens. However, you requested 1 output tokens and your prompt contains at least 131072 input tokens."}`;

describe("pi.detector", () => {
  it("verdict with a verified excerpt → finding", async () => {
    const text = "const x = 1;\n// Автор: Иван Петров\n";
    const spawn = fakeSpawnResponding(
      verdictJsonl(
        verdict([
          {
            kind: "person-name",
            line: 2,
            excerpt: "Иван Петров",
            rationale: "employee full name",
          },
        ]),
      ),
    );
    const result = await detector({ spawnImpl: spawn }).scan(input(item(text)));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      kind: "person-name",
      span: { startLine: 2, endLine: 2 },
      confidence: "medium",
    });
    expect(result.usage).toEqual({ input: 100, output: 20, attempts: 1 });
    expect(result.diagnostics).toBeUndefined();
  });

  it("passes the configured thinking level to pi and keeps low by default", async () => {
    const levelOf = async (over: Partial<PiDetectorOptions>) => {
      const spawn = fakeSpawnResponding(verdictJsonl(verdict([])));
      await detector({ ...over, spawnImpl: spawn }).scan(input(item("x")));
      const call = spawn.mock.calls[0] as unknown as [string, string[]];
      return call[1][call[1].indexOf("--thinking") + 1];
    };
    expect(await levelOf({})).toBe("low");
    expect(await levelOf({ thinking: "off" })).toBe("off");
  });

  it("invalid verdict → error pi-verdict-invalid after bounded retries, usage sums attempts", async () => {
    const spawn = fakeSpawnResponding(verdictJsonl("no json at all"));
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    // An unusable verdict must not read as "checked clean": error status
    // keeps the file uncached and unresumed, so a rerun calls pi again.
    // Malformed verdicts are stochastic slips — retried a bounded number
    // of times before surfacing the error, with every attempt's tokens
    // counted.
    if (result.status !== "error") throw new Error("expected error");
    expect(result.code).toBe("pi-verdict-invalid");
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(result.usage).toEqual({ input: 300, output: 60, attempts: 3 });
  });

  it("counts native retry steps in one process without changing its final verdict", async () => {
    const stdout = [
      verdictJsonl("native retry failure", "error", {
        input: 11,
        output: 3,
        cacheRead: 7,
        cacheWrite: 5,
        reasoning: 2,
      }),
      JSON.stringify({ type: "auto_retry_start", attempt: 1 }),
      verdictJsonl(verdict([]), "stop", {
        input: 23,
        output: 6,
        cacheRead: 29,
        cacheWrite: 31,
        reasoning: 4,
      }),
    ].join("\n");
    const result = await detector({
      spawnImpl: fakeSpawnResponding(stdout),
    }).scan(input(item("synthetic clean file")));
    expect(result).toMatchObject({
      status: "ok",
      findings: [],
      usage: { input: 106, output: 9, attempts: 1 },
    });
  });

  it("counts cache tokens once for every answered verdict attempt", async () => {
    const spawn = fakeSpawnResponding(
      verdictJsonl("invalid verdict", "stop", {
        input: 100,
        output: 20,
        cacheRead: 50,
        cacheWrite: 25,
      }),
    );
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toMatchObject({
      status: "error",
      code: "pi-verdict-invalid",
      usage: { input: 525, output: 60, attempts: 3 },
    });
  });

  it("retry failing at process level keeps the tokens and attempts already spent", async () => {
    let calls = 0;
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      if (calls === 0) child.respond(verdictJsonl("no json at all"));
      else child.respond("", 1);
      calls += 1;
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({
      status: "error",
      code: "pi-exit",
      usage: { input: 100, output: 20, attempts: 2 },
    });
  });

  it("invalid verdict on the first attempt → retried, second verdict wins", async () => {
    const text = "const x = 1;\n// Автор: Иван Петров\n";
    let calls = 0;
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      child.respond(
        calls === 0
          ? verdictJsonl("no json at all")
          : verdictJsonl(
              verdict([
                {
                  kind: "person-name",
                  line: 2,
                  excerpt: "Иван Петров",
                  rationale: "employee full name",
                },
              ]),
            ),
      );
      calls += 1;
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item(text)));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ kind: "person-name" });
    expect(result.usage).toEqual({ input: 200, output: 40, attempts: 2 });
  });

  it("verdict with every finding dropped → error pi-verdict-invalid, usage retained", async () => {
    const spawn = fakeSpawnResponding(
      verdictJsonl(
        verdict([
          {
            kind: "credential-secret",
            line: 1,
            excerpt: "no-such-text",
            rationale: "hallucination",
          },
          {
            kind: "internal-domain",
            line: 2,
            excerpt: "also-absent",
            rationale: "hallucination",
          },
        ]),
      ),
    );
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    if (result.status !== "error") throw new Error("expected error");
    expect(result.code).toBe("pi-verdict-invalid");
    expect(spawn).toHaveBeenCalledTimes(3);
    expect(result.usage).toEqual({ input: 300, output: 60, attempts: 3 });
  });

  it("genuine empty verdict → ok clean, no diagnostics", async () => {
    const spawn = fakeSpawnResponding(verdictJsonl(verdict([])));
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(0);
    expect(result.diagnostics).toBeUndefined();
    expect(result.usage).toEqual({ input: 100, output: 20, attempts: 1 });
  });

  it("excerpt off the claimed line → finding dropped + diagnostics", async () => {
    const spawn = fakeSpawnResponding(
      verdictJsonl(
        verdict([
          {
            kind: "credential-secret",
            line: 5,
            excerpt: "no-such-text",
            rationale: "hallucination",
          },
          {
            kind: "internal-domain",
            line: 1,
            excerpt: "northwind.example",
            rationale: "internal domain",
          },
        ]),
      ),
    );
    const result = await detector({ spawnImpl: spawn }).scan(
      input(item("host api.northwind.example\n")),
    );
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.kind).toBe("internal-domain");
    expect(result.diagnostics?.[0]?.code).toBe("pi-excerpt-dropped");
  });

  it("exit 0 without message_end then a good answer → ok, usage summed", async () => {
    const spawn = sequenceSpawn(["", 0], [good]);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.usage).toEqual({ input: 100, output: 20, attempts: 2 });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it("no message on every attempt → error pi-no-message after the budget", async () => {
    const spawn = sequenceSpawn(["", 0]);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-no-message" });
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it("stopReason error then a good answer → ok, usage summed", async () => {
    const spawn = sequenceSpawn([verdictJsonl(verdict([]), "error")], [good]);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.usage).toEqual({ input: 200, output: 40, attempts: 2 });
  });

  it.each([
    ["error", "pi-stop-error"],
    ["aborted", "pi-stop-aborted"],
    ["whatever the provider says", "pi-stop-other"],
    ["constructor", "pi-stop-other"],
    ["__proto__", "pi-stop-other"],
  ])(
    "stopReason %s on every attempt → error %s with summed usage",
    async (stopReason, code) => {
      const spawn = sequenceSpawn([verdictJsonl(verdict([]), stopReason)]);
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item("x")),
      );
      expect(result).toEqual({
        status: "error",
        code,
        usage: { input: 300, output: 60, attempts: 3 },
      });
      expect(spawn).toHaveBeenCalledTimes(3);
    },
  );

  it.each(["length", "max_tokens"])(
    "stopReason %s → single call, error pi-stop-length (same input reproduces it)",
    async (stopReason) => {
      const spawn = sequenceSpawn([verdictJsonl(verdict([]), stopReason)]);
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item("x")),
      );
      expect(result).toEqual({
        status: "error",
        code: "pi-stop-length",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(1);
    },
  );

  it("context overflow → single call, error pi-context-exceeded, no provider text", async () => {
    const spawn = sequenceSpawn([providerErrorJsonl(CONTEXT_EXCEEDED)]);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({
      status: "error",
      code: "pi-context-exceeded",
      usage: { input: 100, output: 20, attempts: 1 },
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("maximum context length");
  });

  it("another provider error text keeps the retried pi-stop-error", async () => {
    const spawn = sequenceSpawn([
      providerErrorJsonl("502: upstream connect error or disconnect"),
    ]);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({
      status: "error",
      code: "pi-stop-error",
      usage: { input: 300, output: 60, attempts: 3 },
    });
    expect(spawn).toHaveBeenCalledTimes(3);
  });
});
