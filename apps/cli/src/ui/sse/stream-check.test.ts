import {
  AGW_AUTH_REJECTED_REASON,
  AGW_NO_KEY_REASON,
  AGW_UNREACHABLE_REASON,
  PI_UNKNOWN_REASON,
} from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import { createStateCell, setCell, updateCell } from "../../scan-command/state-cell.js";
import { createStreamChecker } from "./stream-check.js";

const depsOf = (env: NodeJS.ProcessEnv) => ({
  exec: () => Promise.resolve({ ok: true as const }),
  env,
  probeUrl: () => Promise.resolve({ ok: true }),
  exists: () => Promise.resolve(true),
});

describe("createStreamChecker", () => {
  it("marks missing keys unavailable without leaking values", async () => {
    await splitStep0006();
  });

  it("keeps the terminal-only --streams oss hint out of dashboard verdicts", async () => {
    await splitStep0013();
  });

  it("keeps raw probe stderr and paths out of dashboard reasons", async () => {
    await splitStep0014();
  });

  it("keeps fio available when gitleaks is missing", async () => {
    await splitStep0011();
  });

  it("never surfaces git issues — no target paths or stderr in verdicts", async () => {
    await splitStep0017();
  });

  splitStep0021();
});

function caseSetup0003(): import("./stream-check.js").StreamChecker {
  return createStreamChecker(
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
}

function caseStep0004(
  options: readonly ReturnType<
    typeof import("../cache-warning/dto.js").defaultStreamOptions
  >[number][],
): void {
  options.forEach((option) => {
    {
      expect(option.preflight?.reason ?? "").not.toContain("git");
      expect(option.preflight?.reason ?? "").not.toContain("SECRET-STDERR");
    }
  });
  expect(options.every((o) => o.preflight?.ok === true)).toBe(true);
}

function caseSetup0001(): import("./stream-check.js").StreamChecker {
  return createStreamChecker(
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
}

function caseStep0002(
  text: string,
  options: readonly ReturnType<
    typeof import("../cache-warning/dto.js").defaultStreamOptions
  >[number][],
): void {
  expect(text).not.toContain("SECRET-STDERR");
  expect(text).not.toContain("/home/developer");
  expect(options.find((o) => o.id === "pi")?.preflight?.ok).toBe(false);
  expect(options.find((o) => o.id === "oss")?.toolPreflight?.gitleaks?.ok).toBe(false);
}

async function splitStep0001(): Promise<void> {
  const pings = createStateCell(0);
  const checker = createStreamChecker(
    { AGW_API_KEY: "k", AGW_USER_ID: "u" },
    {
      ...depsOf({}),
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
}

async function splitStep0002(): Promise<void> {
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
}

async function splitStep0003(
  pinged: import("../../scan-command/state-cell.js").StateCell<boolean>,
): Promise<void> {
  const checker = createStreamChecker(
    {},
    {
      ...depsOf({}),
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
}

function splitStep0004(): void {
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
}

async function splitStep0005(): Promise<void> {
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
}

async function splitStep0006(): Promise<void> {
  const checker = createStreamChecker({}, depsOf({}));
  const { options } = await checker.check();
  const agw = options.find((o) => o.id === "agw");
  expect(agw?.preflight?.ok).toBe(false);
  expect(agw?.preflight?.state).toBe("unavailable");
  expect(agw?.preflight?.reason).toBe(AGW_NO_KEY_REASON);
  expect(agw?.preflight?.reason).not.toContain("preflight:");
  expect(JSON.stringify(options)).not.toContain("sentinel");
}

async function splitStep0007(
  checker: import("./stream-check.js").StreamChecker,
  calls: import("../../scan-command/state-cell.js").StateCell<number>,
): Promise<void> {
  await checker.check();
  await checker.check();
  expect(calls.get()).toBeGreaterThan(0);
  const firstCalls = calls.get();
  await checker.check();
  expect(calls.get()).toBe(firstCalls);
}

async function splitStep0008(
  calls: import("../../scan-command/state-cell.js").StateCell<number>,
): Promise<void> {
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
  await splitStep0007(checker, calls);
}

async function splitStep0009(): Promise<void> {
  const checker = createStreamChecker({ LLM_API_KEY: "d" }, depsOf({}));
  const { options } = await checker.check();
  const pi = options.find((o) => o.id === "pi");
  expect(pi?.preflight?.ok).toBe(true);
  expect(pi?.preflight?.state).toBe("unknown");
  expect(pi?.preflight?.reason).toBe(PI_UNKNOWN_REASON);
}

async function splitStep0010(checker: import("./stream-check.js").StreamChecker): Promise<void> {
  const { options } = await checker.check();
  const oss = options.find((o) => o.id === "oss");
  expect(oss?.preflight?.ok).toBe(true);
  expect(oss?.toolPreflight?.gitleaks?.ok).toBe(false);
  expect(oss?.toolPreflight?.fio?.ok).toBe(true);
}

async function splitStep0011(): Promise<void> {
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
  await splitStep0010(checker);
}

async function splitStep0012(checker: import("./stream-check.js").StreamChecker): Promise<void> {
  const { options } = await checker.check();
  const pi = options.find((o) => o.id === "pi");
  expect(pi?.preflight?.ok).toBe(false);
  expect(JSON.stringify(options)).not.toContain("--streams oss");
}

async function splitStep0013(): Promise<void> {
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
  await splitStep0012(checker);
}

async function splitStep0014(): Promise<void> {
  const checker = caseSetup0001();
  const { options } = await checker.check();
  const text = JSON.stringify(options);
  caseStep0002(text, options);
}

async function splitStep0015(checker: import("./stream-check.js").StreamChecker): Promise<void> {
  const { options } = await checker.check();
  const pi = options.find((o) => o.id === "pi");
  expect(pi?.preflight?.ok).toBe(false);
  expect(pi?.preflight?.state).toBe("unavailable");
}

async function splitStep0016(): Promise<void> {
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
  await splitStep0015(checker);
}

async function splitStep0017(): Promise<void> {
  const checker = caseSetup0003();
  const { options } = await checker.check();
  caseStep0004(options);
}

async function splitStep0018(
  checker: import("./stream-check.js").StreamChecker,
  pings: import("../../scan-command/state-cell.js").StateCell<number>,
): Promise<void> {
  const [first, second] = await Promise.all([checker.check(), checker.check()]);
  expect(pings.get()).toBe(1);
  expect(second).toBe(first);
}

async function splitStep0019(): Promise<void> {
  const pings = createStateCell(0);
  const checker = createStreamChecker(
    {
      AGW_API_KEY: "k",
      AGW_USER_ID: "u",
      AGW_BASE_URL: "https://agw.example.invalid/v1",
    },
    {
      ...depsOf({}),
      agwPing: () => {
        updateCell(pings, (currentValue) => currentValue + 1);
        return new Promise((resolve) => setTimeout(() => resolve("ok" as const), 20));
      },
    },
  );
  await splitStep0018(checker, pings);
}

function splitStep0020(): void {
  it("reports a missing AGW key without calling the service", async () => {
    const pinged = createStateCell(false);
    await splitStep0003(pinged);
  });
  it("never reports Pi as ok without a live answer", async () => {
    await splitStep0009();
  });
  it("marks Pi unavailable when the binary is missing", async () => {
    await splitStep0016();
  });
  it("shares one flight between concurrent checks", async () => {
    await splitStep0019();
  });
  splitStep0004();
}

function splitStep0021(): void {
  it("caches the probed catalog for 5 minutes", async () => {
    const calls = createStateCell(0);
    await splitStep0008(calls);
  });
  it("reports AGW as unavailable without pinging when AGW_BASE_URL is missing", async () => {
    await splitStep0001();
  });
  it("reports AGW auth rejection as unavailable with the shared phrase", async () => {
    await splitStep0005();
  });
  it("maps AGW network failure to unknown", async () => {
    await splitStep0002();
  });
  splitStep0020();
}
