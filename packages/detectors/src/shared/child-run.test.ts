import { EventEmitter } from "node:events";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ChildErrorKind,
  ChildLike,
  ChildRunOptions,
  ChildRunProfile,
  ChildSpawnFn,
} from "./child-run.js";
import { runChild } from "./child-run.js";

const makeTestError = (kind: ChildErrorKind, message: string): Error =>
  Object.assign(new Error(message), { kind, name: "TestError" });

const profile = (abortCheckAfterWiring = false): ChildRunProfile => ({
  makeError: (kind, message) => makeTestError(kind, message),
  timeoutMessage: (ms) => `t${String(ms)}`,
  overflowMessage: (stream, max) => `${stream}>${String(max)}`,
  exitMessage: (code) => `exit ${code === null ? "null" : String(code)}`,
  abortCheckAfterWiring,
});

interface FakeChildOptions {
  readonly stdinThrows?: boolean;
}

const createFakeStdin = (options: FakeChildOptions, log: (entry: string) => void) => {
  const stdinBuf = vi.fn<(chunk: string) => void>();
  const stdinOn = vi.fn<(event: "error", cb: (error: Error) => void) => void>();
  const stdin = {
    write: (chunk: string) => {
      if (options.stdinThrows === true) throw new Error("write failed");
      stdinBuf(chunk);
      log("write");
    },
    end: () => undefined,
    on: stdinOn,
  };
  return { stdin, stdinBuf, stdinOn };
};

const createFakeChild = (options: FakeChildOptions = {}) => {
  const emitter = new EventEmitter();
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const log = vi.fn<(entry: string) => void>();
  const kills = vi.fn<(signal?: NodeJS.Signals) => boolean>();
  const { stdin, stdinBuf, stdinOn } = createFakeStdin(options, log);
  const listen = emitter.on.bind(emitter);
  const unlisten = emitter.off.bind(emitter);
  const child: ChildLike = {
    stdin,
    stdout,
    stderr,
    on: listen,
    off: unlisten,
    kill: (signal: NodeJS.Signals = "SIGTERM") => {
      kills(signal);
      log("kill");
      return true;
    },
  };
  return { child, emitter, stdout, stderr, stdinBuf, log, kills, stdinOn };
};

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

const signals = (kills: ReturnType<typeof vi.fn>): readonly unknown[] =>
  (kills.mock.calls as readonly (readonly unknown[])[]).map(([signal]) => signal);

const logged = (log: ReturnType<typeof vi.fn>): readonly unknown[] =>
  (log.mock.calls as readonly (readonly unknown[])[]).map(([entry]) => entry);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const basicRunTest = (): void => {
  it("passes argv, a copy of env and cwd (only when set); feeds stdin; close 0 resolves", async () => {
    const fake = createFakeChild();
    const spawn = vi.fn<ChildSpawnFn>(() => fake.child);
    const options = opts({ cwd: "/cfg" });
    const promise = runChild(options, spawn, profile());
    expect(spawn.mock.calls[0]?.[2].env).not.toBe(options.env);
    expect(spawn).toHaveBeenCalledWith("tool", ["--x"], {
      env: { PATH: "/bin" },
      cwd: "/cfg",
    });
    expect(fake.stdinBuf.mock.calls.map(([chunk]) => chunk)).toEqual(["in"]);
    fake.stdout.emit("data", Buffer.from("ab"));
    fake.stderr.emit("data", Buffer.from("c"));
    fake.emitter.emit("close", 0, null);
    await expect(promise).resolves.toEqual({ stdout: "ab", stderr: "c" });

    const noCwd = vi.fn<ChildSpawnFn>(() => createFakeChild().child);
    void runChild(opts(), noCwd, profile());
    expect(noCwd.mock.calls[0]?.[2]).not.toHaveProperty("cwd");
  });
};

const timeoutCloseTest = (): void => {
  it("timeout: SIGTERM first, SIGKILL only after the grace, settles only on close", async () => {
    const fake = createFakeChild();
    const settled = vi.fn();
    const promise = runChild(opts(), () => fake.child, profile()).finally(settled);
    const result = outcome(promise);
    await vi.advanceTimersByTimeAsync(100);
    expect(signals(fake.kills)).toEqual(["SIGTERM"]);
    expect(settled).not.toHaveBeenCalled();
    fake.emitter.emit("close", null, "SIGTERM");
    const done = await result;
    expect(done).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "t100" },
    });
    // Close cancelled the escalation timer: no late SIGKILL.
    await vi.advanceTimersByTimeAsync(50);
    expect(signals(fake.kills)).toEqual(["SIGTERM"]);
  });
};

const timeoutKillTest = (): void => {
  it("timeout: a child that ignores SIGTERM is SIGKILLed after the grace and the run fails", async () => {
    const fake = createFakeChild();
    const result = outcome(runChild(opts(), () => fake.child, profile()));
    await vi.advanceTimersByTimeAsync(100 + 20);
    expect(signals(fake.kills)).toEqual(["SIGTERM", "SIGKILL"]);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "t100" },
    });
  });
};

const overflowTest = (): void => {
  it("output overflow across stdout+stderr kills the child; later events no-op", async () => {
    const fake = createFakeChild();
    const result = outcome(runChild(opts(), () => fake.child, profile()));
    fake.stdout.emit("data", Buffer.from("12345"));
    fake.stderr.emit("data", Buffer.from("6789"));
    expect(signals(fake.kills)).toEqual(["SIGKILL"]);
    fake.emitter.emit("close", 0, null);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "outputOverflow", message: "stderr>8" },
    });
  });
};

const alreadyAbortedTest = (): void => {
  it("an already-aborted signal rejects without spawning", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = vi.fn<ChildSpawnFn>(() => createFakeChild().child);
    const done = await outcome(runChild(opts({ signal: controller.signal }), spawn, profile()));
    expect(done).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "aborted" },
    });
    expect(spawn).not.toHaveBeenCalled();
  });
};

const abortAfterStartTest = (): void => {
  it("abort after start: SIGKILL and an aborted timeout; the deadline is disarmed", async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const result = outcome(
      runChild(opts({ signal: controller.signal }), () => fake.child, profile()),
    );
    controller.abort();
    expect(signals(fake.kills)).toEqual(["SIGKILL"]);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "timeout", message: "aborted" },
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(signals(fake.kills)).toEqual(["SIGKILL"]);
  });
};

const abortDuringSpawnTest = (): void => {
  it.each([
    { after: false, order: ["kill", "write"] },
    { after: true, order: ["write", "kill"] },
  ])(
    "abort during spawn (abortCheckAfterWiring=$after) kills in order $order",
    async ({ after, order }) => {
      const controller = new AbortController();
      const fake = createFakeChild();
      const result = outcome(
        runChild(
          opts({ signal: controller.signal }),
          () => {
            controller.abort();
            return fake.child;
          },
          profile(after),
        ),
      );
      expect(signals(fake.kills)).toEqual(["SIGKILL"]);
      expect(logged(fake.log)).toEqual(order);
      expect(await result).toMatchObject({
        ok: false,
        error: { kind: "timeout", message: "aborted" },
      });
    },
  );
};

const closeDisarmsTest = (): void => {
  it("close 0 disarms the deadline and the abort listener", async () => {
    const controller = new AbortController();
    const fake = createFakeChild();
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    const result = runChild(opts({ signal: controller.signal }), () => fake.child, profile());
    fake.emitter.emit("close", 0, null);
    await result;
    await vi.advanceTimersByTimeAsync(500);
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
    expect(signals(fake.kills)).toEqual([]);
  });
};

const exitCodeTest = (): void => {
  it("non-zero and null exit codes reject as exit", async () => {
    const first = createFakeChild();
    const firstResult = outcome(runChild(opts(), () => first.child, profile()));
    first.emitter.emit("close", 3, null);
    expect(await firstResult).toMatchObject({
      ok: false,
      error: { kind: "exit", message: "exit 3" },
    });
    const second = createFakeChild();
    const secondResult = outcome(runChild(opts(), () => second.child, profile()));
    second.emitter.emit("close", null, "SIGSEGV");
    expect(await secondResult).toMatchObject({
      ok: false,
      error: { kind: "exit", message: "exit null" },
    });
  });
};

const spawnErrorTest = (): void => {
  it("a spawn error event rejects as spawnFailed with the error text", async () => {
    const fake = createFakeChild();
    const result = outcome(runChild(opts(), () => fake.child, profile()));
    fake.emitter.emit("error", new Error("ENOENT"));
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "spawnFailed", message: "ENOENT" },
    });
  });
};

const stdinThrowTest = (): void => {
  it("a throwing stdin write kills the child and fails as spawnFailed", async () => {
    const fake = createFakeChild({ stdinThrows: true });
    const done = await outcome(runChild(opts(), () => fake.child, profile()));
    expect(signals(fake.kills)).toEqual(["SIGKILL"]);
    expect(done).toMatchObject({
      ok: false,
      error: { kind: "spawnFailed", message: "write failed" },
    });
  });
};

const stdinEpipeTest = (): void => {
  it("a stdin EPIPE is swallowed; the close code reports the failure", async () => {
    const fake = createFakeChild();
    const result = outcome(runChild(opts(), () => fake.child, profile()));
    const handler = fake.stdinOn.mock.calls[0]?.[1];
    expect(() => handler?.(new Error("EPIPE"))).not.toThrow();
    fake.emitter.emit("close", 1, null);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "exit" },
    });
  });
};

const firstEventWinsTest = (): void => {
  it("the first terminal event wins", async () => {
    const fake = createFakeChild();
    const result = outcome(runChild(opts(), () => fake.child, profile()));
    fake.emitter.emit("error", new Error("boom"));
    fake.emitter.emit("close", 0, null);
    fake.stdout.emit("data", Buffer.from("0123456789"));
    await vi.advanceTimersByTimeAsync(500);
    expect(await result).toMatchObject({
      ok: false,
      error: { kind: "spawnFailed", message: "boom" },
    });
    // Overflow still kills a runaway child, but cannot change the outcome.
    expect(signals(fake.kills)).toEqual(["SIGKILL"]);
  });
};

describe("runChild", () => {
  basicRunTest();
  timeoutCloseTest();
  timeoutKillTest();
  overflowTest();
  alreadyAbortedTest();
  abortAfterStartTest();
  abortDuringSpawnTest();
  closeDisarmsTest();
  exitCodeTest();
  spawnErrorTest();
  stdinThrowTest();
  stdinEpipeTest();
  firstEventWinsTest();
});
