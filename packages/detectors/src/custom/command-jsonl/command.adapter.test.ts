import { describe, expect, it, vi } from "vitest";

import { createFakeChild } from "../../shared/fake-child.fixture.js";
import type { CustomCommandOptions, CustomSpawnFn } from "./command.adapter.js";
import { customCommandEnv, runCustomCommand } from "./command.adapter.js";

const opts = (over: Partial<CustomCommandOptions> = {}): CustomCommandOptions => ({
  command: "corp-lint",
  args: ["--json"],
  env: { PATH: "/bin" },
  cwd: "/cfg",
  input: "file text",
  timeoutMs: 50,
  killGraceMs: 10,
  maxOutputBytes: 1024,
  ...over,
});

const successTest = (): void => {
  it("success: argv without shell, stdin receives input, close 0 → stdout", async () => {
    const child = createFakeChild();
    const spawn = vi.fn<CustomSpawnFn>(() => child);
    const promise = runCustomCommand(opts(), spawn);
    expect(child.stdinBuf.join("")).toBe("file text");
    child.finish(0, '{"kind":"person-name","excerpt":"Иван"}\n');
    await expect(promise).resolves.toMatchObject({
      stdout: '{"kind":"person-name","excerpt":"Иван"}\n',
    });
    expect(spawn).toHaveBeenCalledWith(
      "corp-lint",
      ["--json"],
      expect.objectContaining({ env: { PATH: "/bin" }, cwd: "/cfg" }),
    );
  });
};

const exitTest = (): void => {
  it("exit code ≠0 → custom-exit", async () => {
    const child = createFakeChild();
    const promise = runCustomCommand(opts(), () => child);
    child.finish(1, "", "boom");
    await expect(promise).rejects.toMatchObject({ code: "custom-exit" });
  });
};

const timeoutTest = (): void => {
  it("timeout → SIGTERM then SIGKILL, code custom-timeout", async () => {
    const child = createFakeChild();
    const promise = runCustomCommand(opts({ timeoutMs: 20, killGraceMs: 15 }), () => child);
    await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
    expect(child.kills).toContain("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(child.kills).toContain("SIGKILL");
  });
};

const timeoutCloseTest = (): void => {
  it("timeout settles only after the process closes", async () => {
    vi.useFakeTimers();
    try {
      const child = createFakeChild();
      const settled = vi.fn();
      const promise = runCustomCommand(
        opts({ timeoutMs: 100, killGraceMs: 10_000 }),
        () => child,
      ).catch((error: unknown) => {
        settled();
        return error;
      });
      await vi.advanceTimersByTimeAsync(100);
      expect(child.kills).toEqual(["SIGTERM"]);
      await vi.advanceTimersByTimeAsync(5000);
      // The slot must stay held while the process is still alive.
      expect(settled).not.toHaveBeenCalled();
      child.emit("close", null, "SIGTERM");
      await expect(promise).resolves.toMatchObject({ code: "custom-timeout" });
      expect(child.kills).toEqual(["SIGTERM"]);
    } finally {
      vi.useRealTimers();
    }
  });
};

const timeoutGraceTest = (): void => {
  it("timeout gives up after the SIGKILL grace when no close ever arrives", async () => {
    vi.useFakeTimers();
    try {
      const child = createFakeChild();
      const promise = runCustomCommand(
        opts({ timeoutMs: 100, killGraceMs: 500 }),
        () => child,
      ).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(600);
      await expect(promise).resolves.toMatchObject({ code: "custom-timeout" });
      expect(child.kills).toEqual(["SIGTERM", "SIGKILL"]);
    } finally {
      vi.useRealTimers();
    }
  });
};

const preAbortedTest = (): void => {
  it("an already-aborted signal fails the run before spawning a child", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = vi.fn(() => createFakeChild());
    await expect(
      runCustomCommand(opts({ signal: controller.signal }), spawn),
    ).rejects.toMatchObject({ code: "custom-timeout" });
    expect(spawn).not.toHaveBeenCalled();
  });
};

const abortBeforeListenerTest = (): void => {
  it("an abort landing before the listener is armed still kills the run", async () => {
    const controller = new AbortController();
    const child = createFakeChild();
    // Abort inside spawn: the caller's pre-check has passed, the abort
    // listener is not armed yet — an already-aborted signal never fires it.
    const promise = runCustomCommand(opts({ signal: controller.signal }), () => {
      controller.abort();
      return child;
    });
    await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
    expect(child.kills).toContain("SIGKILL");
  });
};

const stdinFailureTest = (): void => {
  it("kills the child when its stdin cannot be written", async () => {
    const child = createFakeChild();
    child.stdin.write.mockImplementation(() => {
      throw new Error("EPIPE");
    });
    child.kill.mockImplementation((signal?: NodeJS.Signals) => {
      queueMicrotask(() => child.emit("close", null, signal ?? null));
      return true;
    });
    const promise = runCustomCommand(opts(), () => child);

    // The child never received its input: fail() disarms the deadline, so
    // the failure path itself has to terminate it.
    await expect(promise).rejects.toMatchObject({
      code: "custom-spawn-failed",
    });
    expect(child.kills).toContain("SIGKILL");
  });
};

const timerUnrefTest = (): void => {
  it("deadline and SIGKILL-grace timers are unref'd", async () => {
    const realSetTimeout = globalThis.setTimeout;
    const timers = vi.fn<(delay: number, timer: NodeJS.Timeout) => void>();
    const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      ...args: Parameters<typeof setTimeout>
    ) => {
      const timer = realSetTimeout(...args);
      timers(Number(args[1]), timer);
      return timer;
    }) as typeof setTimeout);
    try {
      const promise = runCustomCommand(opts({ timeoutMs: 21, killGraceMs: 17 }), () =>
        createFakeChild(),
      );
      await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
    } finally {
      spy.mockRestore();
    }
    const timerFor = (delay: number): NodeJS.Timeout | undefined =>
      timers.mock.calls.find(([seen]) => seen === delay)?.[1];
    expect(timerFor(21)?.hasRef()).toBe(false);
    expect(timerFor(17)?.hasRef()).toBe(false);
  });
};

const spawnErrorTest = (): void => {
  it("spawn error → custom-spawn-failed", async () => {
    const child = createFakeChild();
    const promise = runCustomCommand(opts(), () => child);
    child.emit("error", new Error("ENOENT"));
    await expect(promise).rejects.toMatchObject({
      code: "custom-spawn-failed",
    });
  });
};

const overflowTest = (): void => {
  it("stdout overflow → custom-output-overflow + kill", async () => {
    const child = createFakeChild();
    const promise = runCustomCommand(opts({ maxOutputBytes: 8 }), () => child);
    child.stdout.emit("data", Buffer.from("0123456789"));
    await expect(promise).rejects.toMatchObject({
      code: "custom-output-overflow",
    });
    expect(child.kills).toContain("SIGKILL");
  });
};

const externalAbortTest = (): void => {
  it("external abort → kill + custom-timeout", async () => {
    const child = createFakeChild();
    const controller = new AbortController();
    const promise = runCustomCommand(opts({ signal: controller.signal }), () => child);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
    expect(child.kills).toContain("SIGKILL");
  });
};

const abortDuringSpawnTest = (): void => {
  it("an abort landing during spawn kills before stdin is fed", async () => {
    const controller = new AbortController();
    const child = createFakeChild();
    const log = vi.fn<(entry: string) => void>();
    child.stdin.write.mockImplementation(() => {
      log("write");
    });
    child.kill.mockImplementation(() => {
      log("kill");
      return true;
    });
    const promise = runCustomCommand(opts({ signal: controller.signal }), () => {
      controller.abort();
      return child;
    });
    await expect(promise).rejects.toMatchObject({ code: "custom-timeout" });
    expect(log.mock.calls.map(([entry]) => entry)).toEqual(["kill", "write"]);
  });
};

const messagesTest = (): void => {
  it("timeout and overflow messages reach the operator verbatim", async () => {
    const slow = createFakeChild();
    await expect(
      runCustomCommand(opts({ timeoutMs: 20, killGraceMs: 5 }), () => slow),
    ).rejects.toMatchObject({
      code: "custom-timeout",
      message: "custom-timeout: custom command exceeded 20 ms",
    });
    const loud = createFakeChild();
    const promise = runCustomCommand(opts({ maxOutputBytes: 8 }), () => loud);
    loud.stderr.emit("data", Buffer.from("0123456789"));
    await expect(promise).rejects.toMatchObject({
      code: "custom-output-overflow",
      message: "custom-output-overflow: output exceeded 8 bytes",
    });
  });
};

describe("runCustomCommand", () => {
  successTest();
  exitTest();
  timeoutTest();
  timeoutCloseTest();
  timeoutGraceTest();
  preAbortedTest();
  abortBeforeListenerTest();
  stdinFailureTest();
  timerUnrefTest();
  spawnErrorTest();
  overflowTest();
  externalAbortTest();
  abortDuringSpawnTest();
  messagesTest();
});

const allowlistTest = (): void => {
  it("allowlist: PATH/HOME plus headersEnv values — nothing else", () => {
    const env = customCommandEnv(
      { "X-Api-Key": "TOOL_KEY" },
      {
        PATH: "/bin",
        HOME: "/h",
        TOOL_KEY: "secret",
        AWS_SECRET_ACCESS_KEY: "leak-me-not",
      },
    );
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", TOOL_KEY: "secret" });
  });
};

const baselineKeyTest = (): void => {
  it("never hands the baseline key to the child", () => {
    const env = customCommandEnv(
      { "X-Api-Key": "TOOL_KEY" },
      {
        PATH: "/bin",
        TOOL_KEY: "tool",
        CODESCAN_BASELINE_KEY: "abc".repeat(8),
      },
    );
    expect(env).not.toHaveProperty("CODESCAN_BASELINE_KEY");
    expect(Object.values(env)).not.toContain("abc".repeat(8));
  });
};

const missingEnvTest = (): void => {
  it("missing referenced env var → custom-missing-env naming the var", () => {
    expect(() => customCommandEnv({ "X-Api-Key": "ABSENT_KEY" }, { PATH: "/bin" })).toThrow(
      'custom-missing-env: env var "ABSENT_KEY" referenced by headersEnv is not set',
    );
  });
};

const absentPathTest = (): void => {
  it("drops PATH/HOME when absent instead of leaking undefined", () => {
    const env = customCommandEnv(undefined, { SOME: "x" });
    expect(env).toEqual({});
  });
};

describe("customCommandEnv", () => {
  allowlistTest();
  baselineKeyTest();
  missingEnvTest();
  absentPathTest();
});
