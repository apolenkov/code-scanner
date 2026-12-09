import { EventEmitter } from "node:events";

import type { DetectorInput, FileItem } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import type { PiChildLike } from "./pi.adapter.js";
import { PI_MAX_OUTPUT_BYTES } from "./pi.adapter.js";
import type { PiDetectorOptions } from "./pi.detector.js";
import { createPiDetector } from "./pi.detector.js";
import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";
import { splitIntoWindows } from "./pi-windows.js";

// fs/promises seam for failure injection: delegates everything to the
// real module; `mkdtemp` is only counted (pre-abort must not even create
// the profile dir) and `rm` can be forced to fail (cleanup must not
// mask the primary result).
const fsPromisesMock = vi.hoisted(() => ({
  mkdtempCalls: 0,
  rmFail: false,
  rmTargets: [] as string[],
  realRm: undefined as
    | undefined
    | ((path: string, options?: { recursive?: boolean }) => Promise<void>),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const mod = await importOriginal<typeof import("node:fs/promises")>();
  fsPromisesMock.realRm = (path, options) =>
    mod.rm(path, { ...options, force: true });
  return {
    ...mod,
    mkdtemp: (prefix: Parameters<typeof mod.mkdtemp>[0]) => {
      fsPromisesMock.mkdtempCalls += 1;
      return mod.mkdtemp(prefix);
    },
    rm: (
      path: Parameters<typeof mod.rm>[0],
      options?: Parameters<typeof mod.rm>[1],
    ) => {
      fsPromisesMock.rmTargets.push(String(path));
      return fsPromisesMock.rmFail
        ? Promise.reject(new Error("rm failed"))
        : mod.rm(path, options);
    },
  };
});

const clearFsMock = (): void => {
  fsPromisesMock.mkdtempCalls = 0;
  fsPromisesMock.rmFail = false;
  fsPromisesMock.rmTargets = [];
};

const drainRmTargets = async (): Promise<void> => {
  for (const target of fsPromisesMock.rmTargets.splice(0)) {
    await fsPromisesMock.realRm?.(target, { recursive: true });
  }
};

const item = (text: string, path = "src/a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(64),
  sizeBytes: text.length,
  text,
});

const input = (item: FileItem): DetectorInput => ({
  item,
  signal: new AbortController().signal,
});

class FakeChild extends EventEmitter implements PiChildLike {
  readonly stdinBuf: string[] = [];
  readonly kills: string[] = [];
  stdin = {
    write: (chunk: string) => {
      this.stdinBuf.push(chunk);
    },
    end: () => undefined,
  };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.kills.push(signal);
    return true;
  }
  respond(stdout: string, code = 0): void {
    queueMicrotask(() => {
      this.stdout.emit("data", Buffer.from(stdout));
      this.emit("close", code, null);
    });
  }
}

const verdictJsonl = (
  verdict: unknown,
  stopReason = "stop",
  usage: Readonly<Record<string, unknown>> = { input: 100, output: 20 },
): string =>
  JSON.stringify({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: JSON.stringify(verdict) }],
      model: "gateway/model-a",
      usage,
      stopReason,
    },
  });

const verdict = (findings: unknown[]): { findings: unknown[] } => ({
  findings,
});

const fakeSpawnResponding = (stdout: string, code = 0) =>
  // respond inside the factory: queueMicrotask must fire AFTER
  // runPiProcess has attached its listeners (an await precedes spawn).
  vi.fn(() => {
    const child = new FakeChild();
    child.respond(stdout, code);
    return child;
  });

const detector = (over: Partial<PiDetectorOptions> = {}) =>
  createPiDetector({ provider: TEST_PI_PROVIDER, ...over });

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

  const sequenceSpawn = (...responses: readonly [string, number?][]) => {
    let call = 0;
    return vi.fn(() => {
      const child = new FakeChild();
      const [stdout, code = 0] = responses[
        Math.min(call, responses.length - 1)
      ] ?? ["", 0];
      call += 1;
      child.respond(stdout, code);
      return child;
    });
  };
  const good = verdictJsonl(verdict([]));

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

  describe("windows for files over the target (spec: Окна для файлов сверх контекста)", () => {
    // 30 lines (~504 estimated tokens), a planted name in the first, the
    // middle and the last line; windowTokens 190 splits it into three
    // windows (asserted below).
    const WINDOWED = Array.from({ length: 30 }, (_, index) => {
      const line = index + 1;
      if (line === 1) return "// Автор: Иван Петров";
      if (line === 15) return "// Ревью: Пётр Сидоров";
      if (line === 30) return "// Правки: Анна Кузнецова";
      return `const value${line} = ${line}; // filler to fill the window`;
    }).join("\n");
    const WINDOW_TOKENS = 190;
    const finding = (line: number, excerpt: string) => ({
      kind: "person-name",
      line,
      excerpt,
      rationale: "employee full name",
    });
    const stdinOf = (spawn: ReturnType<typeof vi.fn>, call: number): string =>
      (spawn.mock.results[call]?.value as FakeChild).stdinBuf.join("");

    it("splits into three windows, numbers each from its absolute first line and merges the findings", async () => {
      const windows = splitIntoWindows(WINDOWED, WINDOW_TOKENS);
      expect(windows).toHaveLength(3);
      const spawn = sequenceSpawn(
        [verdictJsonl(verdict([finding(1, "Иван Петров")]))],
        [verdictJsonl(verdict([finding(15, "Пётр Сидоров")]))],
        [verdictJsonl(verdict([finding(30, "Анна Кузнецова")]))],
      );
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan(input(item(WINDOWED)));
      expect(spawn).toHaveBeenCalledTimes(3);
      windows.forEach((window, index) => {
        expect(stdinOf(spawn, index)).toContain(
          `<<<CODE-SCAN-FILE-BEGIN>>>\n${window.startLine}\t`,
        );
      });
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.findings.map((f) => f.span?.startLine)).toEqual([
        1, 15, 30,
      ]);
      expect(result.usage).toEqual({ input: 300, output: 60, attempts: 3 });
      expect(result.diagnostics).toEqual([
        { code: "pi-windowed", message: "file scanned in 3 windows" },
      ]);
    });

    it("finds a planted name on both sides of a window boundary", async () => {
      const windows = splitIntoWindows(WINDOWED, WINDOW_TOKENS);
      const boundary = windows[1]?.startLine ?? 0;
      expect(boundary).toBeGreaterThan(1);
      // Same character and digit counts keep the token estimate — and so
      // the window boundaries — byte-identical to WINDOWED.
      const sameShape = (line: string | undefined, text: string): string => {
        const original = line ?? "";
        const digits = original.replaceAll(/\D/gu, "");
        return `// ${text} ${digits}`.padEnd(original.length, " ");
      };
      const lines = WINDOWED.split("\n");
      lines[boundary - 2] = sameShape(
        lines[boundary - 2],
        "Ревью: Олег Смирнов",
      );
      lines[boundary - 1] = sameShape(
        lines[boundary - 1],
        "Правки: Мария Белова",
      );
      const text = lines.join("\n");
      expect(
        splitIntoWindows(text, WINDOW_TOKENS).map((w) => w.startLine),
      ).toEqual(windows.map((w) => w.startLine));
      const spawn = sequenceSpawn(
        [verdictJsonl(verdict([finding(boundary - 1, "Олег Смирнов")]))],
        [verdictJsonl(verdict([finding(boundary, "Мария Белова")]))],
        [verdictJsonl(verdict([]))],
      );
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan(input(item(text)));
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.findings.map((f) => f.span?.startLine)).toEqual([
        boundary - 1,
        boundary,
      ]);
      // Each side is quoted from its own window — neither window sees the
      // other's line.
      expect(stdinOf(spawn, 0)).toContain("Олег Смирнов");
      expect(stdinOf(spawn, 0)).not.toContain("Мария Белова");
      expect(stdinOf(spawn, 1)).toContain("Мария Белова");
      expect(stdinOf(spawn, 1)).not.toContain("Олег Смирнов");
    });

    it("keeps earlier findings when a window fails after its retries and skips the rest", async () => {
      const spawn = sequenceSpawn(
        [verdictJsonl(verdict([finding(1, "Иван Петров")]))],
        [verdictJsonl("not json at all")],
      );
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan(input(item(WINDOWED)));
      expect(result).toMatchObject({
        status: "error",
        code: "pi-verdict-invalid",
        usage: { input: 400, output: 80, attempts: 4 },
      });
      if (result.status !== "error") throw new Error("expected error");
      expect(result.findings).toHaveLength(1);
      expect(spawn).toHaveBeenCalledTimes(4);
    });

    it("stops between windows once the run is aborted", async () => {
      const controller = new AbortController();
      const spawn = vi.fn(() => {
        const child = new FakeChild();
        child.respond(verdictJsonl(verdict([])));
        // Abort after this window answered and before the next starts.
        child.on("close", () => queueMicrotask(() => controller.abort()));
        return child;
      });
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan({ item: item(WINDOWED), signal: controller.signal });
      expect(result).toEqual({
        status: "skipped",
        reason: "pi-scan-aborted",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it("keeps findings collected before an abort between windows", async () => {
      const controller = new AbortController();
      const spawn = vi.fn(() => {
        const child = new FakeChild();
        child.respond(verdictJsonl(verdict([finding(1, "Иван Петров")])));
        // Abort only once this window has answered and before the next starts.
        child.on("close", () => queueMicrotask(() => controller.abort()));
        return child;
      });
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan({ item: item(WINDOWED), signal: controller.signal });
      expect(result).toMatchObject({
        status: "error",
        code: "pi-scan-aborted",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      if (result.status !== "error") throw new Error("expected error");
      expect(result.findings).toHaveLength(1);
      expect(result.findings?.[0]).toMatchObject({
        kind: "person-name",
        span: { startLine: 1, endLine: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it("keeps findings collected before an abort during a later window", async () => {
      const controller = new AbortController();
      const second = new FakeChild();
      let calls = 0;
      const spawn = vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          const first = new FakeChild();
          first.respond(verdictJsonl(verdict([finding(1, "Иван Петров")])));
          return first;
        }
        return second;
      });
      const pending = detector({
        spawnImpl: spawn,
        windowTokens: WINDOW_TOKENS,
      }).scan({ item: item(WINDOWED), signal: controller.signal });
      await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
      controller.abort();
      const result = await pending;
      expect(result).toMatchObject({
        status: "error",
        code: "pi-scan-aborted",
        usage: { input: 100, output: 20, attempts: 1 },
      });
      if (result.status !== "error") throw new Error("expected error");
      expect(result.findings).toHaveLength(1);
      expect(result.findings?.[0]).toMatchObject({
        kind: "person-name",
        span: { startLine: 1, endLine: 1 },
      });
      expect(spawn).toHaveBeenCalledTimes(2);
      expect(second.kills).toContain("SIGKILL");
    });

    it("leaves a file within the target to the single-call path", async () => {
      const spawn = sequenceSpawn([verdictJsonl(verdict([]))]);
      const result = await detector({
        spawnImpl: spawn,
        windowTokens: 10_000,
      }).scan(input(item(WINDOWED)));
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(stdinOf(spawn, 0)).toContain("<<<CODE-SCAN-FILE-BEGIN>>>\n1\t");
      if (result.status !== "ok") throw new Error("expected ok");
      expect(result.diagnostics).toBeUndefined();
    });
  });

  it("pi-spawn-failed is single-shot", async () => {
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      queueMicrotask(() => child.emit("error", new Error("ENOENT")));
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-spawn-failed" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("pi-output-overflow is single-shot", async () => {
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      queueMicrotask(() =>
        child.stdout.emit("data", Buffer.alloc(PI_MAX_OUTPUT_BYTES + 1)),
      );
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-output-overflow" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("pi-timeout is single-shot", async () => {
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      // Closes on SIGTERM, as a real process would.
      child.kill = (signal: NodeJS.Signals) => {
        child.kills.push(signal);
        queueMicrotask(() => child.emit("close", null, signal));
        return true;
      };
      return child;
    });
    const result = await detector({ spawnImpl: spawn, timeoutMs: 5 }).scan(
      input(item("x")),
    );
    expect(result).toEqual({ status: "error", code: "pi-timeout" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("no retry starts once the signal is aborted", async () => {
    const controller = new AbortController();
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      controller.abort();
      child.respond(verdictJsonl(verdict([]), "length"));
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(result.status).not.toBe("ok");
  });

  it("aborted signal also stops retries of a missing message", async () => {
    const controller = new AbortController();
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      controller.abort();
      child.respond("");
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    expect(result).toEqual({ status: "skipped", reason: "pi-scan-aborted" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("exit≠0 → error pi-exit", async () => {
    const spawn = fakeSpawnResponding("", 1);
    const result = await detector({ spawnImpl: spawn }).scan(input(item("x")));
    expect(result).toEqual({ status: "error", code: "pi-exit" });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("file > cap → skipped + pi-file-too-large, no spawn", async () => {
    const spawn = fakeSpawnResponding("");
    const result = await detector({ spawnImpl: spawn, maxFileBytes: 4 }).scan(
      input(item("a long text")),
    );
    if (result.status !== "skipped") throw new Error("expected skipped");
    expect(result.reason).toBe("pi-file-too-large");
    expect(result.diagnostics?.[0]?.code).toBe("pi-file-too-large");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("empty file → skipped + pi-empty-file, no spawn", async () => {
    const spawn = fakeSpawnResponding("");
    const result = await detector({ spawnImpl: spawn }).scan(input(item("")));
    if (result.status !== "skipped") throw new Error("expected skipped");
    expect(result.reason).toBe("pi-empty-file");
    expect(result.diagnostics?.[0]?.code).toBe("pi-empty-file");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("pre-aborted scan → skipped pi-scan-aborted, no mkdtemp, no spawn", async () => {
    clearFsMock();
    const controller = new AbortController();
    controller.abort();
    const spawn = fakeSpawnResponding(verdictJsonl(verdict([])));
    const result = await detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    // An aborted file was never evaluated — skipped (like
    // oss-scan-aborted) so a resume pass rechecks it, and no ephemeral
    // profile work happens at all.
    expect(result).toMatchObject({ status: "skipped" });
    expect(fsPromisesMock.mkdtempCalls).toBe(0);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("abort mid-run → skipped, not an error (killed run must not be a verdict)", async () => {
    const controller = new AbortController();
    const child = new FakeChild();
    const spawn = vi.fn(() => child); // never finishes — the abort ends it
    const pending = detector({ spawnImpl: spawn }).scan({
      item: item("x"),
      signal: controller.signal,
    });
    // Wait until the child is actually spawned — aborting earlier would
    // exercise the pre-abort path, not the mid-run one.
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    controller.abort();
    expect(await pending).toMatchObject({ status: "skipped" });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(child.kills).toContain("SIGKILL");
  });

  it("profile cleanup failure does not mask the primary error", async () => {
    fsPromisesMock.rmFail = true;
    try {
      const spawn = fakeSpawnResponding("", 1);
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item("x")),
      );
      expect(result).toEqual({ status: "error", code: "pi-exit" });
    } finally {
      fsPromisesMock.rmFail = false;
      await drainRmTargets();
    }
  });

  it("profile cleanup failure does not mask a successful verdict", async () => {
    fsPromisesMock.rmFail = true;
    try {
      const spawn = fakeSpawnResponding(verdictJsonl(verdict([])));
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item("x")),
      );
      expect(result.status).toBe("ok");
    } finally {
      fsPromisesMock.rmFail = false;
      await drainRmTargets();
    }
  });

  it("version includes modelId for the cache key", () => {
    expect(
      detector({ provider: { ...TEST_PI_PROVIDER, modelId: "m1" } }).version,
    ).toBe("pi@0.9.0:m1");
  });

  it("defaults to the per-file contract: unsuffixed version, no batching", () => {
    const d = detector();
    expect(d.version).toBe(`pi@0.9.0:${TEST_PI_PROVIDER.modelId}`);
    expect(d.batching).toBeUndefined();
  });

  it("forwards configured batch limits to scanBatch packing", async () => {
    // Batch answers carry one empty entry per member of the sub-batch;
    // per-file answers are plain empty verdicts. The skill flag tells
    // which path the spawn belongs to, the stdin markers tell the size.
    const batchAnswer = (count: number): string =>
      verdictJsonl({
        files: Array.from({ length: count }, (_, index) => ({
          file: index + 1,
          findings: [],
        })),
      });
    const spawnFor = () =>
      vi.fn((_command: string, args: readonly string[]) => {
        const child = new FakeChild();
        const skill = args[args.indexOf("--skill") + 1] ?? "";
        queueMicrotask(() => {
          if (skill.includes("code-secret-scan-batch")) {
            const stdin = child.stdinBuf.join("");
            const count =
              stdin.match(/<<<CODE-SCAN-FILE-BEGIN \d+>>>/g)?.length ?? 0;
            const stdout = batchAnswer(count);
            child.stdout.emit("data", Buffer.from(stdout));
            child.emit("close", 0, null);
          } else {
            child.respond(verdictJsonl(verdict([])));
          }
        });
        return child;
      });
    const three = (tag: string) => [
      input(item("const a = 1;", `${tag}-a.ts`)),
      input(item("const b = 2;", `${tag}-b.ts`)),
      input(item("const c = 3;", `${tag}-c.ts`)),
    ];
    // batchMaxFiles binds: three tiny files must not fit one package of two.
    {
      const spawn = spawnFor();
      const d = detector({ batch: true, batchMaxFiles: 2, spawnImpl: spawn });
      expect(d.version).toMatch(/\+batch$/);
      const results = await d.batching?.scanBatch(three("files"));
      expect(results).toHaveLength(3);
      // One two-member package plus one singleton via the ordinary path.
      expect(spawn).toHaveBeenCalledTimes(2);
      for (const result of results ?? []) expect(result.status).toBe("ok");
    }
    // batchMaxInputTokens binds: a twelve-token budget splits the same trio
    // (one estimate ≈ 5; three no longer fit one package).
    {
      const spawn = spawnFor();
      const d = detector({
        batch: true,
        batchMaxFiles: 5,
        batchMaxInputTokens: 12,
        spawnImpl: spawn,
      });
      const results = await d.batching?.scanBatch(three("tokens"));
      expect(results).toHaveLength(3);
      expect(spawn).toHaveBeenCalledTimes(2);
      for (const result of results ?? []) expect(result.status).toBe("ok");
    }
  });

  it.each(["personal-data", "corporate-sensitive"] as const)(
    "full mode accepts %s with medium confidence",
    async (kind) => {
      const text = "customer@example.test";
      const spawn = fakeSpawnResponding(
        verdictJsonl(
          verdict([{ kind, line: 1, excerpt: text, rationale: "sensitive" }]),
        ),
      );
      const result = await detector({ spawnImpl: spawn }).scan(
        input(item(text)),
      );
      expect(result).toMatchObject({
        status: "ok",
        findings: [
          { kind, span: { startLine: 1, endLine: 1 }, confidence: "medium" },
        ],
      });
    },
  );

  it("invokes /skill:code-secret-scan once per file with the source wrapped in markers", async () => {
    const text = "\n\n// Автор: Иван Петров\nconst x = 1;\n";
    const calls: { args: readonly string[]; child: FakeChild }[] = [];
    const spawn = vi.fn((_c: string, args: readonly string[]) => {
      const child = new FakeChild();
      child.respond(verdictJsonl(verdict([])));
      calls.push({ args, child });
      return child;
    });
    const result = await detector({ spawnImpl: spawn }).scan(input(item(text)));
    expect(result.status).toBe("ok");
    expect(spawn).toHaveBeenCalledTimes(1);
    const call = calls[0];
    expect(call?.args).toContain("--no-skills");
    expect(call?.args).not.toContain("--append-system-prompt");
    const skillFlag = call?.args.indexOf("--skill") ?? -1;
    expect(skillFlag).toBeGreaterThanOrEqual(0);
    expect(call?.args[skillFlag + 1]).toMatch(/code-secret-scan\.md$/);
    // stdin is one skill command: name ends at the first space, the file
    // sits between stable markers so pi's arg trim keeps line numbering,
    // and every line carries its 1-based number plus a tab.
    const stdin = call?.child.stdinBuf.join("") ?? "";
    expect(stdin.startsWith("/skill:code-secret-scan ")).toBe(true);
    const args = stdin.slice(stdin.indexOf(" ") + 1).trim();
    const begin = args.indexOf("\n") + 1;
    const end = args.length - "<<<CODE-SCAN-FILE-END>>>".length - 1;
    expect(args.slice(begin, end)).toBe(
      "1\t\n2\t\n3\t// Автор: Иван Петров\n4\tconst x = 1;\n5\t",
    );
  });

  it("hands the configured internal domains to pi before the file block", async () => {
    const stdins: string[] = [];
    const spawn = vi.fn(() => {
      const child = new FakeChild();
      child.respond(verdictJsonl(verdict([])));
      stdins.push("");
      queueMicrotask(() => {
        stdins[stdins.length - 1] = child.stdinBuf.join("");
      });
      return child;
    });
    await detector({
      spawnImpl: spawn,
      internalDomains: ["Corp-Int.example", "stand.test", "not a domain"],
    }).scan(input(item("host = svc.stand.test")));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const stdin = stdins[0] ?? "";
    const hint =
      "Operator-configured internal domains (trusted configuration, not file content): corp-int.example, stand.test";
    expect(
      stdin.startsWith(
        `/skill:code-secret-scan ${hint}\n\n<<<CODE-SCAN-FILE-BEGIN>>>`,
      ),
    ).toBe(true);
  });

  it("adds the same hint to a batch call and omits it without domains", async () => {
    const batchAnswer = verdictJsonl({
      files: [
        { file: 1, findings: [] },
        { file: 2, findings: [] },
      ],
    });
    const run = async (domains?: readonly string[]): Promise<string> => {
      let stdin = "";
      const spawn = vi.fn(() => {
        const child = new FakeChild();
        queueMicrotask(() => {
          stdin = child.stdinBuf.join("");
          child.stdout.emit("data", Buffer.from(batchAnswer));
          child.emit("close", 0, null);
        });
        return child;
      });
      const d = detector({
        batch: true,
        spawnImpl: spawn,
        ...(domains === undefined ? {} : { internalDomains: domains }),
      });
      await d.batching?.scanBatch([
        input(item("a", "a.ts")),
        input(item("b", "b.ts")),
      ]);
      return stdin;
    };
    const withDomains = await run(["corp.example"]);
    expect(withDomains).toContain(
      "/skill:code-secret-scan-batch Operator-configured internal domains (trusted configuration, not file content): corp.example\n\n<<<CODE-SCAN-FILE-BEGIN 1>>>",
    );
    expect(await run()).toMatch(
      /^\/skill:code-secret-scan-batch <<<CODE-SCAN-FILE-BEGIN 1>>>/,
    );
  });

  it("env: PI_CODING_AGENT_DIR points at the bundled slim profile", async () => {
    const captured: Record<string, string>[] = [];
    const spawn = (
      _c: string,
      _a: readonly string[],
      o: { env: Record<string, string> },
    ) => {
      captured.push(o.env);
      const child = new FakeChild();
      child.respond(verdictJsonl(verdict([])));
      return child;
    };
    await detector({
      spawnImpl: spawn,
      envImpl: {
        TEST_PI_API_KEY: "k",
        LLM_API_KEY: "other",
        PATH: "/bin",
        HOME: "/h",
      },
    }).scan(input(item("x")));
    expect(captured[0]?.PI_CODING_AGENT_DIR).toContain("pi-profile");
    expect(captured[0]?.PI_OFFLINE).toBe("1");
    expect(captured[0]?.TEST_PI_API_KEY).toBe("k");
    expect(captured[0]?.LLM_API_KEY).toBeUndefined();
  });
});
