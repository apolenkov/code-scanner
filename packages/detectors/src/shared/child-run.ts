// One child-process run, shared by the pi runner (pi/pi-run.ts) and the
// custom-command transport (custom/command.adapter.ts): stdin = one input
// string, stdout+stderr buffered under one shared byte cap, deadline
// SIGTERM→SIGKILL, external abort. Callers differ only in the error type and
// message texts (the profile), argv[0]/cwd (the options) and where an abort
// landing during spawn is noticed (profile.abortCheckAfterWiring).

import type { RunContext, RunEvent, RunState } from "./child-run-machine.js";
import { applyEvent, initialState } from "./child-run-machine.js";

/** Minimal ChildProcess surface — the test injection point. */
export interface ChildLike {
  readonly stdin: {
    write(chunk: string): unknown;
    end(): unknown;
    on?(event: "error", cb: (error: Error) => void): unknown;
  } | null;
  readonly stdout: {
    on(event: "data", cb: (chunk: Buffer) => void): unknown;
    off(event: "data", cb: (chunk: Buffer) => void): unknown;
  } | null;
  readonly stderr: {
    on(event: "data", cb: (chunk: Buffer) => void): unknown;
    off(event: "data", cb: (chunk: Buffer) => void): unknown;
  } | null;
  on(event: "error", cb: (error: Error) => void): unknown;
  on(event: "close", cb: (code: number | null, sig: NodeJS.Signals | null) => void): unknown;
  off(event: "error", cb: (error: Error) => void): unknown;
  off(event: "close", cb: (code: number | null, sig: NodeJS.Signals | null) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}

export type ChildSpawnFn = (
  command: string,
  args: readonly string[],
  options: { env: Record<string, string>; cwd?: string },
) => ChildLike;

export interface ChildRunOptions {
  /** argv[0] — never joined into a shell string. */
  readonly command: string;
  readonly args: readonly string[];
  /** Env allowlist — pre-built map. */
  readonly env: Readonly<Record<string, string>>;
  /** Child working directory; omitted → inherit. */
  readonly cwd?: string;
  /** Text written to stdin. */
  readonly input: string;
  readonly timeoutMs: number;
  /** Grace between SIGTERM and SIGKILL. */
  readonly killGraceMs: number;
  /** Cap on stdout+stderr; overflow → kill + outputOverflow. */
  readonly maxOutputBytes: number;
  readonly signal?: AbortSignal;
}

export interface ChildRunResult {
  readonly stdout: string;
  readonly stderr: string;
}

export type ChildErrorKind = "timeout" | "spawnFailed" | "exit" | "outputOverflow";

/** What differs between the callers: error type and message texts. */
export interface ChildRunProfile {
  /** Maps a terminal failure to the caller's error class and code. An
   * external abort is reported as kind "timeout", message "aborted". */
  readonly makeError: (kind: ChildErrorKind, message: string) => Error;
  readonly timeoutMessage: (timeoutMs: number) => string;
  readonly overflowMessage: (stream: "stdout" | "stderr", maxBytes: number) => string;
  readonly exitMessage: (code: number | null) => string;
  /** true: an abort that landed during spawn is noticed after all handlers
   * and stdin are wired; false: right after the abort listener is armed,
   * before the child handlers and stdin. */
  readonly abortCheckAfterWiring: boolean;
}

/** Once settled, only the shared byte cap still matters: as before, output
 * on a runaway child is counted and overflow kills it without changing the
 * outcome. */
const watchOverflow = (ctx: RunContext, state: RunState): void => {
  const fire = (chunk: Buffer): void => {
    cleanup();
    const outputBytes = state.outputBytes + chunk.length;
    if (outputBytes > ctx.options.maxOutputBytes) {
      ctx.child.kill("SIGKILL");
    }
    watchOverflow(ctx, { ...state, outputBytes });
  };
  const onStdout = (chunk: Buffer): void => {
    fire(chunk);
  };
  const onStderr = (chunk: Buffer): void => {
    fire(chunk);
  };
  ctx.child.stdout?.on("data", onStdout);
  ctx.child.stderr?.on("data", onStderr);
  const cleanup = (): void => {
    ctx.child.stdout?.off("data", onStdout);
    ctx.child.stderr?.off("data", onStderr);
  };
};

const scheduleTimer = (deadline: number, onFire: () => void): NodeJS.Timeout => {
  const timer = setTimeout(onFire, Math.max(0, deadline - Date.now()));
  // unref: guards only matter while the child (a live handle) runs.
  timer.unref();
  return timer;
};

const schedulePhaseTimer = (state: RunState, onFire: (event: RunEvent) => void): NodeJS.Timeout =>
  state.timedOut
    ? scheduleTimer(state.killDeadline ?? state.deadline, () => {
        onFire({ kind: "killTimeout" });
      })
    : scheduleTimer(state.deadline, () => {
        onFire({ kind: "timeout" });
      });

const childHandlers = (fire: (event: RunEvent) => void) => ({
  onError: (error: Error): void => {
    fire({ kind: "childError", error });
  },
  onStdout: (chunk: Buffer): void => {
    fire({ kind: "data", stream: "stdout", chunk });
  },
  onStderr: (chunk: Buffer): void => {
    fire({ kind: "data", stream: "stderr", chunk });
  },
  onClose: (code: number | null): void => {
    fire({ kind: "close", code });
  },
});

const createWiring = (
  ctx: RunContext,
  state: RunState,
  fire: (event: RunEvent) => void,
): (() => void) => {
  const timer = schedulePhaseTimer(state, fire);
  const onAbort = (): void => {
    fire({ kind: "abort" });
  };
  const { onError, onStdout, onStderr, onClose } = childHandlers(fire);
  ctx.options.signal?.addEventListener("abort", onAbort, { once: true });
  ctx.child.on("error", onError);
  ctx.child.stdout?.on("data", onStdout);
  ctx.child.stderr?.on("data", onStderr);
  ctx.child.on("close", onClose);
  return () => {
    clearTimeout(timer);
    ctx.options.signal?.removeEventListener("abort", onAbort);
    ctx.child.off("error", onError);
    ctx.child.stdout?.off("data", onStdout);
    ctx.child.stderr?.off("data", onStderr);
    ctx.child.off("close", onClose);
  };
};

/** Input → stdin. EPIPE arrives async on the stream, not from write(): a
 * child that exits before reading stdin would otherwise crash the process
 * with an unhandled 'error' event. The close handler reports the real
 * failure (exit), so the listener only swallows. */
const feedStdin = (child: ChildLike, input: string): Error | undefined => {
  child.stdin?.on?.("error", () => undefined);
  try {
    child.stdin?.write(input);
    child.stdin?.end();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
};

const attach = (ctx: RunContext, state: RunState): ((event: RunEvent) => void) => {
  const fire = (event: RunEvent): void => {
    const outcome = applyEvent(ctx, state, event);
    cleanup();
    if (outcome.next === null) {
      watchOverflow(ctx, outcome.state);
    } else {
      wire(ctx, outcome.next);
    }
  };
  const cleanup = createWiring(ctx, state, fire);
  return fire;
};

const wire = (ctx: RunContext, state: RunState): void => {
  attach(ctx, state);
};

const startRun = (ctx: RunContext, state: RunState): void => {
  if (!ctx.profile.abortCheckAfterWiring && ctx.options.signal?.aborted === true) {
    const outcome = applyEvent(ctx, state, { kind: "abort" });
    watchOverflow(ctx, outcome.state);
    feedStdin(ctx.child, ctx.options.input);
    return;
  }
  const fire = attach(ctx, state);
  const stdinError = feedStdin(ctx.child, ctx.options.input);
  if (stdinError !== undefined) {
    fire({ kind: "stdinError", error: stdinError });
    return;
  }
  if (ctx.profile.abortCheckAfterWiring && ctx.options.signal?.aborted === true) {
    fire({ kind: "abort" });
  }
};

/**
 * Single child run: stdin → stdout/stderr buffers → close. Terminal states:
 * close 0 (Ok), code ≠0 (exit), timeout (SIGTERM→SIGKILL), spawn error
 * (spawnFailed), output overflow (outputOverflow), external abort (reported
 * as timeout — the run was killed). A signal that is already aborted never
 * spawns a process.
 */
export const runChild = (
  options: ChildRunOptions,
  spawnImpl: ChildSpawnFn,
  profile: ChildRunProfile,
): Promise<ChildRunResult> =>
  new Promise<ChildRunResult>((resolve, reject) => {
    if (options.signal?.aborted === true) {
      reject(profile.makeError("timeout", "aborted"));
      return;
    }
    const child = spawnImpl(options.command, options.args, {
      env: { ...options.env },
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    });
    startRun({ child, options, profile, resolve, reject }, initialState(options));
  });
