import {
  AGW_AUTH_REJECTED_REASON,
  AGW_NO_KEY_REASON,
  AGW_UNREACHABLE_REASON,
  PI_UNKNOWN_REASON,
} from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import { createStreamChecker } from "./ui-stream-check.js";

const depsOf = (env: NodeJS.ProcessEnv) => ({
  exec: () => Promise.resolve({ ok: true as const }),
  env,
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
});

describe("createStreamChecker", () => {
  it("marks missing keys unavailable without leaking values", async () => {
    const checker = createStreamChecker({}, depsOf({}));
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(false);
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toBe(AGW_NO_KEY_REASON);
    expect(agw?.preflight?.reason).not.toContain("preflight:");
    expect(JSON.stringify(options)).not.toContain("sentinel");
  });

  it("keeps the terminal-only --streams oss hint out of dashboard verdicts", async () => {
    const checker = createStreamChecker(
      {},
      {
        ...depsOf({}),
        exec: (cmd: string) =>
          cmd === "pi"
            ? Promise.resolve({
                ok: false as const,
                reason: "not-found" as const,
                detail: "pi not found",
              })
            : Promise.resolve({ ok: true as const }),
      },
    );
    const { options } = await checker.check();
    const pi = options.find((o) => o.id === "pi");
    expect(pi?.preflight?.ok).toBe(false);
    expect(JSON.stringify(options)).not.toContain("--streams oss");
  });

  it("keeps raw probe stderr and paths out of dashboard reasons", async () => {
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
        LLM_API_KEY: "d",
      },
      {
        exec: (cmd: string) =>
          cmd === "pi" || cmd === "gitleaks"
            ? Promise.resolve({
                ok: false as const,
                reason: "failed" as const,
                detail: "boom at /home/developer/.pi/token SECRET-STDERR",
              })
            : Promise.resolve({ ok: true as const }),
      },
    );
    const { options } = await checker.check();
    const text = JSON.stringify(options);
    expect(text).not.toContain("SECRET-STDERR");
    expect(text).not.toContain("/home/developer");
    expect(options.find((o) => o.id === "pi")?.preflight?.ok).toBe(false);
    expect(
      options.find((o) => o.id === "oss")?.toolPreflight?.gitleaks?.ok,
    ).toBe(false);
  });

  it("keeps fio available when gitleaks is missing", async () => {
    const checker = createStreamChecker(
      {},
      {
        exec: (cmd: string) =>
          cmd === "gitleaks"
            ? Promise.resolve({
                ok: false as const,
                reason: "not-found" as const,
                detail: "gitleaks not found",
              })
            : Promise.resolve({ ok: true as const }),
      },
    );
    const { options } = await checker.check();
    const oss = options.find((o) => o.id === "oss");
    expect(oss?.preflight?.ok).toBe(true);
    expect(oss?.toolPreflight?.gitleaks?.ok).toBe(false);
    expect(oss?.toolPreflight?.fio?.ok).toBe(true);
  });

  it("never surfaces git issues — no target paths or stderr in verdicts", async () => {
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
        LLM_API_KEY: "d",
      },
      {
        exec: (cmd: string) =>
          cmd === "git"
            ? Promise.resolve({
                ok: false as const,
                reason: "failed" as const,
                detail: "fatal: not a git repository: SECRET-STDERR",
              })
            : Promise.resolve({ ok: true as const }),
        agwPing: () => Promise.resolve("ok" as const),
        gateStatus: () =>
          Promise.resolve({ state: "off" as const, reason: "no gate" }),
      },
    );
    const { options } = await checker.check();
    for (const option of options) {
      expect(option.preflight?.reason ?? "").not.toContain("git");
      expect(option.preflight?.reason ?? "").not.toContain("SECRET-STDERR");
    }
    expect(options.every((o) => o.preflight?.ok === true)).toBe(true);
  });

  it("caches the probed catalog for 5 minutes", async () => {
    let calls = 0;
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
        LLM_API_KEY: "d",
      },
      {
        exec: () => {
          calls += 1;
          return Promise.resolve({ ok: true as const });
        },
        agwPing: () => Promise.resolve("ok" as const),
        gateStatus: () =>
          Promise.resolve({ state: "off" as const, reason: "no gate" }),
      },
    );
    await checker.check();
    await checker.check();
    expect(calls).toBeGreaterThan(0);
    const firstCalls = calls;
    await checker.check();
    expect(calls).toBe(firstCalls);
  });

  it("reports AGW as unavailable without pinging when AGW_BASE_URL is missing", async () => {
    let pings = 0;
    const checker = createStreamChecker(
      { AGW_API_KEY: "k", AGW_USER_ID: "u" },
      {
        ...depsOf({}),
        agwPing: () => {
          pings += 1;
          return Promise.resolve("ok" as const);
        },
      },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toContain("AGW_BASE_URL");
    expect(pings).toBe(0);
  });

  it("reports AGW auth rejection as unavailable with the shared phrase", async () => {
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      { ...depsOf({}), agwPing: () => Promise.resolve("auth" as const) },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(false);
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toBe(AGW_AUTH_REJECTED_REASON);
    expect(typeof agw?.preflight?.checkedAt).toBe("number");
    expect(JSON.stringify(options)).not.toContain("sentinel");
  });

  it("maps AGW network failure to unknown", async () => {
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      {
        ...depsOf({}),
        agwPing: () => Promise.resolve("unreachable" as const),
      },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(true);
    expect(agw?.preflight?.state).toBe("unknown");
    expect(agw?.preflight?.reason).toBe(AGW_UNREACHABLE_REASON);
  });

  it("reports a missing AGW key without calling the service", async () => {
    let pinged = false;
    const checker = createStreamChecker(
      {},
      {
        ...depsOf({}),
        agwPing: () => {
          pinged = true;
          return Promise.resolve("ok" as const);
        },
      },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(false);
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toBe(AGW_NO_KEY_REASON);
    expect(pinged).toBe(false);
  });

  it("never reports Pi as ok without a live answer", async () => {
    const checker = createStreamChecker({ LLM_API_KEY: "d" }, depsOf({}));
    const { options } = await checker.check();
    const pi = options.find((o) => o.id === "pi");
    expect(pi?.preflight?.ok).toBe(true);
    expect(pi?.preflight?.state).toBe("unknown");
    expect(pi?.preflight?.reason).toBe(PI_UNKNOWN_REASON);
  });

  it("marks Pi unavailable when the binary is missing", async () => {
    const checker = createStreamChecker(
      { LLM_API_KEY: "d" },
      {
        ...depsOf({}),
        exec: (cmd: string) =>
          cmd === "pi"
            ? Promise.resolve({
                ok: false as const,
                reason: "not-found" as const,
                detail: "pi not found",
              })
            : Promise.resolve({ ok: true as const }),
      },
    );
    const { options } = await checker.check();
    const pi = options.find((o) => o.id === "pi");
    expect(pi?.preflight?.ok).toBe(false);
    expect(pi?.preflight?.state).toBe("unavailable");
  });

  it("exposes gate status without secrets and shares one flight", async () => {
    let gates = 0;
    let pings = 0;
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
        CODE_SCANNER_PI_GATE_TOKEN: "gate-secret",
      },
      {
        ...depsOf({}),
        agwPing: () => {
          pings += 1;
          return new Promise((resolve) =>
            setTimeout(() => resolve("ok" as const), 20),
          );
        },
        gateStatus: () => {
          gates += 1;
          return Promise.resolve({
            state: "running" as const,
            reason: "gate running",
            revision: "abcdef123456",
          });
        },
      },
    );
    const [first, second] = await Promise.all([
      checker.check(),
      checker.check(),
    ]);
    expect(pings).toBe(1);
    expect(gates).toBe(1);
    expect(first.gate.state).toBe("running");
    expect(second.gate.state).toBe("running");
    expect(JSON.stringify(first)).not.toContain("gate-secret");
    expect(first.gate.revision).toBe("abcdef123456");
  });

  it("reads oss as unknown, never available, when every tool probe times out", async () => {
    vi.useFakeTimers();
    try {
      const checker = createStreamChecker(
        {},
        { ...depsOf({}), exec: () => new Promise(() => undefined) },
      );
      const pending = checker.check();
      await vi.advanceTimersByTimeAsync(20_000);
      const oss = (await pending).options.find((o) => o.id === "oss");
      expect(oss?.preflight?.state).toBe("unknown");
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a silent gate as down after the check ceiling", async () => {
    vi.useFakeTimers();
    try {
      const checker = createStreamChecker(
        {},
        { ...depsOf({}), gateStatus: () => new Promise(() => undefined) },
      );
      const pending = checker.check();
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await pending).gate.state).toBe("down");
    } finally {
      vi.useRealTimers();
    }
  });
});
