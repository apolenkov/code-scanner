// One child-process run, shared by the pi runner (pi/pi-run.ts) and the
// custom-command transport (custom/command.adapter.ts): stdin = one input
// string, stdout+stderr buffered under one shared byte cap, deadline
// SIGTERM→SIGKILL, external abort. Callers differ only in the error type and
// message texts (the profile), argv[0]/cwd (the options) and where an abort
// landing during spawn is noticed (profile.abortCheckAfterWiring).

/** Minimal ChildProcess surface — the test injection point. */
export interface ChildLike {
  readonly stdin: {
    write(chunk: string): unknown;
    end(): unknown;
    on?(event: "error", cb: (error: Error) => void): unknown;
  } | null;
  readonly stdout: {
    on(event: "data", cb: (chunk: Buffer) => void): unknown;
  } | null;
  readonly stderr: {
    on(event: "data", cb: (chunk: Buffer) => void): unknown;
  } | null;
  on(event: "error", cb: (error: Error) => void): unknown;
  on(
    event: "close",
    cb: (code: number | null, sig: NodeJS.Signals | null) => void,
  ): unknown;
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

export type ChildErrorKind =
  "timeout" | "spawnFailed" | "exit" | "outputOverflow";

/** What differs between the callers: error type and message texts. */
export interface ChildRunProfile {
  /** Maps a terminal failure to the caller's error class and code. An
   * external abort is reported as kind "timeout", message "aborted". */
  readonly makeError: (kind: ChildErrorKind, message: string) => Error;
  readonly timeoutMessage: (timeoutMs: number) => string;
  readonly overflowMessage: (
    stream: "stdout" | "stderr",
    maxBytes: number,
  ) => string;
  readonly exitMessage: (code: number | null) => string;
  /** true: an abort that landed during spawn is noticed after all handlers
   * and stdin are wired; false: right after the abort listener is armed,
   * before the child handlers and stdin. */
  readonly abortCheckAfterWiring: boolean;
}

/** Mutable per-run state shared by the process event handlers: the
 * first terminal event (close, timeout, abort, overflow, spawn error)
 * wins and every later one no-ops on `settled`. */
interface ChildRunState {
  /** Bytes seen across stdout+stderr — the overflow cap is shared. */
  outputBytes: number;
  /** First terminal event wins; later handlers no-op. */
  settled: boolean;
  /** SIGKILL escalation timer — armed only inside the timeout branch. */
  killTimer: NodeJS.Timeout | undefined;
  /** Deadline hit, SIGTERM sent: the run settles as a timeout only once the
   * process has closed (or SIGKILL fired), so cleanup never races the child. */
  timedOut: boolean;
  /** Run deadline — armed by wireRun before any handler can fire. */
  timeout: NodeJS.Timeout | undefined;
}

/** Everything one run's event handlers close over. */
interface ChildRun {
  readonly child: ChildLike;
  readonly options: ChildRunOptions;
  readonly profile: ChildRunProfile;
  readonly state: ChildRunState;
  readonly stdoutChunks: Buffer[];
  readonly stderrChunks: Buffer[];
  readonly resolve: (result: ChildRunResult) => void;
  readonly reject: (reason?: unknown) => void;
  readonly onAbort: () => void;
  readonly fail: (error: Error) => void;
}

/** Pure assembly of the run context — no timers, no listeners. The
 * handlers self-reference `run`; they only fire after wiring. */
const createRun = (
  child: ChildLike,
  options: ChildRunOptions,
  profile: ChildRunProfile,
  resolve: (result: ChildRunResult) => void,
  reject: (reason?: unknown) => void,
): ChildRun => {
  const run: ChildRun = {
    child,
    options,
    profile,
    state: {
      outputBytes: 0,
      settled: false,
      killTimer: undefined,
      timedOut: false,
      timeout: undefined,
    },
    stdoutChunks: [],
    stderrChunks: [],
    resolve,
    reject,
    onAbort: () => {
      run.child.kill("SIGKILL");
      run.fail(run.profile.makeError("timeout", "aborted"));
    },
    fail: (error) => {
      if (run.state.settled) {
        return;
      }
      run.state.settled = true;
      clearTimeout(run.state.timeout);
      // killTimer is NOT cleared: the only scenario where it is already
      // armed is the timeout branch, and there SIGKILL must fire after
      // fail.
      run.options.signal?.removeEventListener("abort", run.onAbort);
      run.reject(error);
    },
  };
  return run;
};

const timeoutError = (run: ChildRun): Error =>
  run.profile.makeError(
    "timeout",
    run.profile.timeoutMessage(run.options.timeoutMs),
  );

/** SIGTERM on timeout, SIGKILL after the grace period. The escalation
 * timer is stored on the run so a close during the grace window can
 * still cancel it. */
const armTimeout = (run: ChildRun): void => {
  run.state.timeout = setTimeout(() => {
    const error = timeoutError(run);
    run.state.timedOut = true;
    run.child.kill("SIGTERM");
    // Settle on close; SIGKILL after the grace period is the backstop.
    run.state.killTimer = setTimeout(() => {
      run.child.kill("SIGKILL");
      run.fail(error);
    }, run.options.killGraceMs);
    run.state.killTimer.unref();
  }, run.options.timeoutMs);
  // unref: guards only matter while the child (a live handle) runs.
  run.state.timeout.unref();
};

/** Guarded sink for one output stream: bytes count against the shared
 * cap; overflow kills the child and fails the run, otherwise the chunk
 * is buffered for the close handler. */
const onOutput =
  (stream: "stdout" | "stderr", run: ChildRun) =>
  (chunk: Buffer): void => {
    run.state.outputBytes += chunk.length;
    if (run.state.outputBytes > run.options.maxOutputBytes) {
      run.child.kill("SIGKILL");
      run.fail(
        run.profile.makeError(
          "outputOverflow",
          run.profile.overflowMessage(stream, run.options.maxOutputBytes),
        ),
      );
      return;
    }
    (stream === "stdout" ? run.stdoutChunks : run.stderrChunks).push(chunk);
  };

/** Terminal close: code 0 resolves with the buffered output, any other
 * code rejects as exit. Also the cleanup point — disarm both timers and
 * the abort listener. */
const onClose =
  (run: ChildRun) =>
  (code: number | null): void => {
    if (run.state.settled) {
      return;
    }
    run.state.settled = true;
    clearTimeout(run.state.timeout);
    clearTimeout(run.state.killTimer);
    run.options.signal?.removeEventListener("abort", run.onAbort);
    if (run.state.timedOut) {
      run.reject(timeoutError(run));
    } else if (code === 0) {
      run.resolve({
        stdout: Buffer.concat(run.stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(run.stderrChunks).toString("utf8"),
      });
    } else {
      run.reject(run.profile.makeError("exit", run.profile.exitMessage(code)));
    }
  };

/** Input → stdin. EPIPE arrives async on the stream, not from write(): a
 * child that exits before reading stdin would otherwise crash the process
 * with an unhandled 'error' event. The close handler reports the real
 * failure (exit), so the listener only swallows. */
const feedStdin = (run: ChildRun): void => {
  run.child.stdin?.on?.("error", () => {
    /* swallowed — close reports the real failure */
  });
  try {
    run.child.stdin?.write(run.options.input);
    run.child.stdin?.end();
  } catch (error) {
    // The child will never receive its input: kill it. Routing this through
    // fail() alone would disarm the deadline and leave the child running.
    run.child.kill("SIGKILL");
    run.fail(
      run.profile.makeError(
        "spawnFailed",
        error instanceof Error ? error.message : String(error),
      ),
    );
  }
};

/** Arm the deadline, then wire the process events in registration
 * order: abort listener → error → stdout/stderr data → close → stdin. An
 * abort landing between the pre-spawn check and the listener registration
 * never fires the listener (an already-aborted signal delivers nothing), so
 * it is checked explicitly at the position the profile asks for. */
const wireRun = (run: ChildRun): void => {
  const abortIfAborted = (): void => {
    if (run.options.signal?.aborted === true) {
      run.onAbort();
    }
  };
  armTimeout(run);
  run.options.signal?.addEventListener("abort", run.onAbort, {
    once: true,
  });
  if (!run.profile.abortCheckAfterWiring) {
    abortIfAborted();
  }
  run.child.on("error", (error) => {
    run.fail(run.profile.makeError("spawnFailed", error.message));
  });
  run.child.stdout?.on("data", onOutput("stdout", run));
  run.child.stderr?.on("data", onOutput("stderr", run));
  run.child.on("close", onClose(run));
  feedStdin(run);
  if (run.profile.abortCheckAfterWiring) {
    abortIfAborted();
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
    wireRun(createRun(child, options, profile, resolve, reject));
  });
