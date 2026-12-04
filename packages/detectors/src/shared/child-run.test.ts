import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ChildErrorKind,
  ChildRunOptions,
  ChildRunProfile,
  ChildSpawnFn,
} from "./child-run.js";
import { runChild } from "./child-run.js";

class TestError extends Error {
  constructor(
    readonly kind: ChildErrorKind,
    message: string,
  ) {
    super(message);
  }
}

const profile = (abortCheckAfterWiring = false): ChildRunProfile => ({
  makeError: (kind, message) => new TestError(kind, message),
  timeoutMessage: (ms) => `t${ms}`,
  overflowMessage: (stream, max) => `${stream}>${max}`,
  exitMessage: (code) => `exit ${code ?? "null"}`,
  abortCheckAfterWiring,
});

class FakeChild extends EventEmitter {
  readonly stdinBuf: string[] = [];
  readonly kills: string[] = [];
  /** Order of kill and stdin write calls. */
  readonly log: string[] = [];
  stdinThrows = false;
  stdinErrorHandler: ((error: Error) => void) | undefined;
  readonly stdin = {
    write: (chunk: string) => {
      if (this.stdinThrows) throw new Error("write failed");
      this.stdinBuf.push(chunk);
      this.log.push("write");
    },
    end: () => undefined,
    on: (_event: "error", cb: (error: Error) => void) => {
      this.stdinErrorHandler = cb;
    },
  };
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.kills.push(signal);
    this.log.push("kill");
    return true;
  }
}

const opts = (over: Partial<ChildRunOptions> = {}): ChildRunOptions => ({
  command: "tool",
  args: ["--x"],
  env: { PATH: "/bin" },
  input: "in",
  timeoutMs: 100,
  killGraceMs: 20,
  maxOutputBytes: 8,
  ...over,
});

/** Run and capture the settled outcome without unhandled rejections. */
const outcome = (promise: Promise<unknown>) =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("runChild", () => {
  it("passes argv, a copy of env and cwd (only when set); feeds stdin; close 0 resolves", async () => {
    const child = new FakeChild();
    const spawn = vi.fn<ChildSpawnFn>(() => child);
    const options = opts({ cwd: "/cfg" });
    const promise = runChild(options, spawn, profile());
    expect(spawn.mock.calls[0]?.[2].env).not.toBe(options.env);
    expect(spawn).toHaveBeenCalledWith("tool", ["--x"], {
      env: { PATH: "/bin" },
      cwd: "/cfg",
    });
    expect(child.stdinBuf).toEqual(["in"]);
    child.stdout.emit("data", Buffer.from("ab"));
    child.stderr.emit("data", Buffer.from("c"));
    child.emit("close", 0, null);
    await expect(promise).resolves.toEqual({ stdout: "ab", stderr: "c" });

    const noCwd = vi.fn<ChildSpawnFn>(() => new FakeChild());
    void runChild(opts(), noCwd, profile());
    expect(noCwd.mock.calls[0]?.[2]).not.toHaveProperty("cwd");
  });

  it("timeout: SIGTERM first, SIGKILL only after the grace, settles only on close", async () => {
    const child = new FakeChild();
    const settled = vi.fn();
    const promise = runChild(opts(), () => child, profile()).finally(settled);
    const result = outcome(promise);
    await vi.advanceTimersByTimeAsync(100);
    expect(child.kills).toEqual(["SIGTERM"]);
    expect(settled).not.toHaveBeenCalled();
    child.emit("close", null, "SIGTERM");
    const done = await result;
    expect(done).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "t100" },
    });
    // Close cancelled the escalation timer: no late SIGKILL.
    await vi.advanceTimersByTimeAsync(50);
    expect(child.kills).toEqual(["SIGTERM"]);
  });

  it("timeout: a child that ignores SIGTERM is SIGKILLed after the grace and the run fails", async () => {
    const child = new FakeChild();
    const result = outcome(runChild(opts(), () => child, profile()));
    await vi.advanceTimersByTimeAsync(100 + 20);
    expect(child.kills).toEqual(["SIGTERM", "SIGKILL"]);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "t100" },
    });
  });

  it("output overflow across stdout+stderr kills the child; later events no-op", async () => {
    const child = new FakeChild();
    const result = outcome(runChild(opts(), () => child, profile()));
    child.stdout.emit("data", Buffer.from("12345"));
    child.stderr.emit("data", Buffer.from("6789"));
    expect(child.kills).toEqual(["SIGKILL"]);
    child.emit("close", 0, null);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "outputOverflow", message: "stderr>8" },
    });
  });

  it("an already-aborted signal rejects without spawning", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = vi.fn<ChildSpawnFn>(() => new FakeChild());
    const done = await outcome(
      runChild(opts({ signal: controller.signal }), spawn, profile()),
    );
    expect(done).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "aborted" },
    });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("abort after start: SIGKILL and an aborted timeout; the deadline is disarmed", async () => {
    const controller = new AbortController();
    const child = new FakeChild();
    const result = outcome(
      runChild(opts({ signal: controller.signal }), () => child, profile()),
    );
    controller.abort();
    expect(child.kills).toEqual(["SIGKILL"]);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "aborted" },
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(child.kills).toEqual(["SIGKILL"]);
  });

  it.each([
    { after: false, order: ["kill", "write"] },
    { after: true, order: ["write", "kill"] },
  ])(
    "abort during spawn (abortCheckAfterWiring=$after) kills in order $order",
    async ({ after, order }) => {
      const controller = new AbortController();
      const child = new FakeChild();
      const result = outcome(
        runChild(
          opts({ signal: controller.signal }),
          () => {
            controller.abort();
            return child;
          },
          profile(after),
        ),
      );
      expect(child.kills).toEqual(["SIGKILL"]);
      expect(child.log).toEqual(order);
      expect(await result).toMatchObject({
        ok: false,
        error: { kind: "timeout", message: "aborted" },
      });
    },
  );

  it("close 0 disarms the deadline and the abort listener", async () => {
    const controller = new AbortController();
    const child = new FakeChild();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const result = runChild(
      opts({ signal: controller.signal }),
      () => child,
      profile(),
    );
    child.emit("close", 0, null);
    await result;
    await vi.advanceTimersByTimeAsync(500);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(child.kills).toEqual([]);
  });

  it("non-zero and null exit codes reject as exit", async () => {
    const one = new FakeChild();
    const first = outcome(runChild(opts(), () => one, profile()));
    one.emit("close", 3, null);
    expect(await first).toMatchObject({
      ok: false,
      error: { kind: "exit", message: "exit 3" },
    });
    const two = new FakeChild();
    const second = outcome(runChild(opts(), () => two, profile()));
    two.emit("close", null, "SIGSEGV");
    expect(await second).toMatchObject({
      ok: false,
      error: { kind: "exit", message: "exit null" },
    });
  });

  it("a spawn error event rejects as spawnFailed with the error text", async () => {
    const child = new FakeChild();
    const result = outcome(runChild(opts(), () => child, profile()));
    child.emit("error", new Error("ENOENT"));
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "spawnFailed", message: "ENOENT" },
    });
  });

  it("a throwing stdin write kills the child and fails as spawnFailed", async () => {
    const child = new FakeChild();
    child.stdinThrows = true;
    const done = await outcome(runChild(opts(), () => child, profile()));
    expect(child.kills).toEqual(["SIGKILL"]);
    expect(done).toMatchObject({
      ok: false,
      error: { kind: "spawnFailed", message: "write failed" },
    });
  });

  it("a stdin EPIPE is swallowed; the close code reports the failure", async () => {
    const child = new FakeChild();
    const result = outcome(runChild(opts(), () => child, profile()));
    expect(() => child.stdinErrorHandler?.(new Error("EPIPE"))).not.toThrow();
    child.emit("close", 1, null);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "exit" },
    });
  });

  it("the first terminal event wins", async () => {
    const child = new FakeChild();
    const result = outcome(runChild(opts(), () => child, profile()));
    child.emit("error", new Error("boom"));
    child.emit("close", 0, null);
    child.stdout.emit("data", Buffer.from("0123456789"));
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "spawnFailed", message: "boom" },
    });
    // Overflow still kills a runaway child, but cannot change the outcome.
    expect(child.kills).toEqual(["SIGKILL"]);
  });
});
