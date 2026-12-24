import {
  AGW_AUTH_REJECTED_REASON,
  AGW_NO_KEY_REASON,
  AGW_UNREACHABLE_REASON,
  PI_UNKNOWN_REASON,
} from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import { createStateCell, setCell, updateCell } from "../../scan-command/state-cell.js";
import { createStreamChecker } from "./stream-check.js";

const probeDeps = (env: NodeJS.ProcessEnv) => ({
  exec: () => Promise.resolve({ ok: true as const }),
  env,
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
});

const checkWithMissingPi = async (env: NodeJS.ProcessEnv) => {
  const checker = createStreamChecker(env, {
    ...probeDeps({}),
    exec: (cmd: string) =>
      cmd === "pi"
        ? Promise.resolve({
            ok: false as const,
            reason: "not-found" as const,
            detail: "pi not found",
          })
        : Promise.resolve({ ok: true as const }),
  });
  const { options } = await checker.check();
  return { options, pi: options.find((o) => o.id === "pi") };
};

describe("createStreamChecker — unavailable AGW configuration", () => {
  it("marks missing keys unavailable without leaking values", async () => {
    const checker = createStreamChecker({}, probeDeps({}));
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(false);
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toBe(AGW_NO_KEY_REASON);
    expect(agw?.preflight?.reason).not.toContain("preflight:");
    expect(JSON.stringify(options)).not.toContain("sentinel");
  });

  it("reports AGW as unavailable without pinging when AGW_BASE_URL is missing", async () => {
    const pings = createStateCell(0);
    const checker = createStreamChecker(
      { AGW_API_KEY: "k", AGW_USER_ID: "u" },
      {
        ...probeDeps({}),
        agwPing: () => {
          updateCell(pings, (currentValue) => currentValue + 1);
          return Promise.resolve("ok" as const);
        },
      },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toContain("AGW_BASE_URL");
    expect(pings.get()).toBe(0);
  });
});

describe("createStreamChecker — execution hints", () => {
  it("keeps the terminal-only --streams oss hint out of dashboard verdicts", async () => {
    const { options, pi } = await checkWithMissingPi({});
    expect(pi?.preflight?.ok).toBe(false);
    expect(JSON.stringify(options)).not.toContain("--streams oss");
  });
});

describe("createStreamChecker — probe output redaction", () => {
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
    expect(options.find((o) => o.id === "oss")?.toolPreflight?.gitleaks?.ok).toBe(false);
  });
});

describe("createStreamChecker — missing tools", () => {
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
});

describe("createStreamChecker — git failures", () => {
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
      },
    );
    const { options } = await checker.check();
    options.forEach((option) => {
      expect(option.preflight?.reason ?? "").not.toContain("git");
      expect(option.preflight?.reason ?? "").not.toContain("SECRET-STDERR");
    });
    expect(options.every((o) => o.preflight?.ok === true)).toBe(true);
  });
});

const checkerWithHungGit = (onGit: () => void) =>
  createStreamChecker(
    {},
    {
      ...probeDeps({}),
      exec: (cmd: string) => {
        if (cmd !== "git") return Promise.resolve({ ok: true as const });
        onGit();
        return new Promise(() => undefined);
      },
    },
  );

describe("createStreamChecker — hung git", () => {
  it("answers at once and never calls git", async () => {
    vi.useFakeTimers();
    try {
      const gitCalls = createStateCell(0);
      const answered = createStateCell(false);
      const checker = checkerWithHungGit(() => {
        updateCell(gitCalls, (currentValue) => currentValue + 1);
      });
      const pending = checker.check();
      void pending.then(() => {
        setCell(answered, true);
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(answered.get()).toBe(true);
      const oss = (await pending).options.find((o) => o.id === "oss");
      expect(oss?.preflight?.state).toBe("ok");
      expect(gitCalls.get()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("createStreamChecker — catalog cache", () => {
  it("caches the probed catalog for 5 minutes", async () => {
    const calls = createStateCell(0);
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
        LLM_API_KEY: "d",
      },
      {
        exec: () => {
          updateCell(calls, (currentValue) => currentValue + 1);
          return Promise.resolve({ ok: true as const });
        },
        agwPing: () => Promise.resolve("ok" as const),
      },
    );
    await checker.check();
    await checker.check();
    expect(calls.get()).toBeGreaterThan(0);
    const firstCalls = calls.get();
    await checker.check();
    expect(calls.get()).toBe(firstCalls);
  });
});

describe("createStreamChecker — AGW auth rejection", () => {
  it("reports AGW auth rejection as unavailable with the shared phrase", async () => {
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      { ...probeDeps({}), agwPing: () => Promise.resolve("auth" as const) },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(false);
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toBe(AGW_AUTH_REJECTED_REASON);
    expect(typeof agw?.preflight?.checkedAt).toBe("number");
    expect(JSON.stringify(options)).not.toContain("sentinel");
  });
});

describe("createStreamChecker — AGW network failure", () => {
  it("maps AGW network failure to unknown", async () => {
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      { ...probeDeps({}), agwPing: () => Promise.resolve("unreachable" as const) },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(true);
    expect(agw?.preflight?.state).toBe("unknown");
    expect(agw?.preflight?.reason).toBe(AGW_UNREACHABLE_REASON);
  });
});

describe("createStreamChecker — missing AGW key", () => {
  it("reports a missing AGW key without calling the service", async () => {
    const pinged = createStateCell(false);
    const checker = createStreamChecker(
      {},
      {
        ...probeDeps({}),
        agwPing: () => {
          setCell(pinged, true);
          return Promise.resolve("ok" as const);
        },
      },
    );
    const { options } = await checker.check();
    const agw = options.find((o) => o.id === "agw");
    expect(agw?.preflight?.ok).toBe(false);
    expect(agw?.preflight?.state).toBe("unavailable");
    expect(agw?.preflight?.reason).toBe(AGW_NO_KEY_REASON);
    expect(pinged.get()).toBe(false);
  });
});

describe("createStreamChecker — Pi preflight", () => {
  it("never reports Pi as ok without a live answer", async () => {
    const checker = createStreamChecker({ LLM_API_KEY: "d" }, probeDeps({}));
    const { options } = await checker.check();
    const pi = options.find((o) => o.id === "pi");
    expect(pi?.preflight?.ok).toBe(true);
    expect(pi?.preflight?.state).toBe("unknown");
    expect(pi?.preflight?.reason).toBe(PI_UNKNOWN_REASON);
  });

  it("marks Pi unavailable when the binary is missing", async () => {
    const { pi } = await checkWithMissingPi({ LLM_API_KEY: "d" });
    expect(pi?.preflight?.ok).toBe(false);
    expect(pi?.preflight?.state).toBe("unavailable");
  });
});

describe("createStreamChecker — concurrent checks", () => {
  it("shares one flight between concurrent checks", async () => {
    const pings = createStateCell(0);
    const checker = createStreamChecker(
      {
        AGW_API_KEY: "k",
        AGW_USER_ID: "u",
        AGW_BASE_URL: "https://agw.example.invalid/v1",
      },
      {
        ...probeDeps({}),
        agwPing: () => {
          updateCell(pings, (currentValue) => currentValue + 1);
          return new Promise((resolve) =>
            setTimeout(() => {
              resolve("ok" as const);
            }, 20),
          );
        },
      },
    );
    const [first, second] = await Promise.all([checker.check(), checker.check()]);
    expect(pings.get()).toBe(1);
    expect(second).toBe(first);
  });
});

describe("createStreamChecker — tool probe timeouts", () => {
  it("reads a timed-out tool as unknown while fio, which has no probe, stays ok", async () => {
    vi.useFakeTimers();
    try {
      const checker = createStreamChecker(
        {},
        { ...probeDeps({}), exec: () => new Promise(() => undefined) },
      );
      const pending = checker.check();
      await vi.advanceTimersByTimeAsync(20_000);
      const oss = (await pending).options.find((o) => o.id === "oss");
      expect(oss?.toolPreflight?.gitleaks?.state).toBe("unknown");
      expect(oss?.toolPreflight?.fio?.state).toBe("ok");
      expect(oss?.preflight?.state).toBe("ok");
    } finally {
      vi.useRealTimers();
    }
  });
});
