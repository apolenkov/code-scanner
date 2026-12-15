// Immutable state machine for one child-process run: maps events to the
// next state or a terminal outcome (resolve/reject and kill effects).
import type { ChildLike, ChildRunOptions, ChildRunProfile, ChildRunResult } from "./child-run.js";

export interface RunContext {
  readonly child: ChildLike;
  readonly options: ChildRunOptions;
  readonly profile: ChildRunProfile;
  readonly resolve: (result: ChildRunResult) => void;
  readonly reject: (reason: Error) => void;
}

/** Immutable per-run state threaded through event handlers: the first
 * terminal event wins and every later one is never delivered. */
export interface RunState {
  readonly outputBytes: number;
  readonly stdoutChunks: readonly Buffer[];
  readonly stderrChunks: readonly Buffer[];
  /** Absolute deadline of the run; re-armed on rewiring with the time left. */
  readonly deadline: number;
  /** Deadline hit, SIGTERM sent: settle as timeout on close or after grace. */
  readonly timedOut: boolean;
  readonly killDeadline: number | undefined;
}

export type RunEvent =
  | { readonly kind: "abort" }
  | { readonly kind: "childError"; readonly error: Error }
  | { readonly kind: "stdinError"; readonly error: Error }
  | { readonly kind: "data"; readonly stream: "stdout" | "stderr"; readonly chunk: Buffer }
  | { readonly kind: "close"; readonly code: number | null }
  | { readonly kind: "timeout" }
  | { readonly kind: "killTimeout" };

export type StreamEvent = Extract<RunEvent, { readonly kind: "data" }>;

export const initialState = (options: ChildRunOptions): RunState => ({
  outputBytes: 0,
  stdoutChunks: [],
  stderrChunks: [],
  deadline: Date.now() + options.timeoutMs,
  timedOut: false,
  killDeadline: undefined,
});

const abortedError = (ctx: RunContext): Error => ctx.profile.makeError("timeout", "aborted");

const timeoutError = (ctx: RunContext): Error =>
  ctx.profile.makeError("timeout", ctx.profile.timeoutMessage(ctx.options.timeoutMs));

/** next=null means the run settled; state still carries the latest output
 * totals because a settled run keeps watching output for the overflow kill. */
export interface Outcome {
  readonly next: RunState | null;
  readonly state: RunState;
}

const settled = (state: RunState): Outcome => ({ next: null, state });

const failRun = (ctx: RunContext, error: Error, kill?: NodeJS.Signals): void => {
  if (kill !== undefined) {
    ctx.child.kill(kill);
  }
  ctx.reject(error);
};

const resolveOutput = (ctx: RunContext, state: RunState): void => {
  ctx.resolve({
    stdout: Buffer.concat(state.stdoutChunks).toString("utf8"),
    stderr: Buffer.concat(state.stderrChunks).toString("utf8"),
  });
};

const applyData = (ctx: RunContext, state: RunState, event: StreamEvent): Outcome => {
  const outputBytes = state.outputBytes + event.chunk.length;
  if (outputBytes > ctx.options.maxOutputBytes) {
    const message = ctx.profile.overflowMessage(event.stream, ctx.options.maxOutputBytes);
    failRun(ctx, ctx.profile.makeError("outputOverflow", message), "SIGKILL");
    return settled({ ...state, outputBytes });
  }
  const nextState =
    event.stream === "stdout"
      ? { ...state, outputBytes, stdoutChunks: [...state.stdoutChunks, event.chunk] }
      : { ...state, outputBytes, stderrChunks: [...state.stderrChunks, event.chunk] };
  return { next: nextState, state: nextState };
};

const applyTimeout = (ctx: RunContext, state: RunState): Outcome => {
  ctx.child.kill("SIGTERM");
  const nextState = {
    ...state,
    timedOut: true,
    killDeadline: Date.now() + ctx.options.killGraceMs,
  };
  return { next: nextState, state: nextState };
};

const applyClose = (ctx: RunContext, state: RunState, code: number | null): Outcome => {
  if (state.timedOut) {
    failRun(ctx, timeoutError(ctx));
  } else if (code === 0) {
    resolveOutput(ctx, state);
  } else {
    failRun(ctx, ctx.profile.makeError("exit", ctx.profile.exitMessage(code)));
  }
  return settled(state);
};

export type TerminalEvent = Exclude<RunEvent, StreamEvent | { readonly kind: "timeout" }>;

const applyTerminal = (ctx: RunContext, state: RunState, event: TerminalEvent): Outcome => {
  if (event.kind === "close") {
    return applyClose(ctx, state, event.code);
  }
  if (event.kind === "abort") {
    failRun(ctx, abortedError(ctx), "SIGKILL");
  } else if (event.kind === "killTimeout") {
    failRun(ctx, timeoutError(ctx), "SIGKILL");
  } else if (event.kind === "childError") {
    failRun(ctx, ctx.profile.makeError("spawnFailed", event.error.message));
  } else {
    failRun(ctx, ctx.profile.makeError("spawnFailed", event.error.message), "SIGKILL");
  }
  return settled(state);
};

export const applyEvent = (ctx: RunContext, state: RunState, event: RunEvent): Outcome => {
  if (event.kind === "data") {
    return applyData(ctx, state, event);
  }
  if (event.kind === "timeout") {
    return applyTimeout(ctx, state);
  }
  return applyTerminal(ctx, state, event);
};
