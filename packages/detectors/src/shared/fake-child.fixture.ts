// Shared fake ChildLike for detector transport tests: records stdin, kills
// and events in vi mocks while staying lint-clean (no mutable fields).
import { EventEmitter } from "node:events";

import type { Mock } from "vitest";
import { vi } from "vitest";

import type { ChildLike } from "./child-run.js";

export type FakeStdinWrite = (chunk: string) => void;
export type FakeKill = (signal?: NodeJS.Signals) => boolean;
export type FakeStdinOn = (event: "error", cb: (error: Error) => void) => void;
export type FakeEnd = () => void;

export interface FakeChild extends ChildLike {
  readonly stdin: {
    readonly write: Mock<FakeStdinWrite>;
    readonly end: Mock<FakeEnd>;
    readonly on: Mock<FakeStdinOn>;
  };
  readonly stdout: EventEmitter;
  readonly stderr: EventEmitter;
  readonly stdinBuf: readonly string[];
  readonly kills: readonly string[];
  readonly kill: Mock<FakeKill>;
  emit(event: string, ...args: readonly unknown[]): boolean;
  respond(stdout: string, code?: number): void;
  finish(code: number, stdout?: string, stderr?: string): void;
}

const stdinWrite = (): void => undefined;

const createResponder =
  (stdout: EventEmitter, emit: (event: string, ...args: readonly unknown[]) => boolean) =>
  (stdoutText: string, code = 0): void => {
    queueMicrotask(() => {
      if (stdoutText.length > 0) {
        stdout.emit("data", Buffer.from(stdoutText));
      }
      emit("close", code, null);
    });
  };

const createFinisher =
  (
    stdout: EventEmitter,
    stderr: EventEmitter,
    emit: (event: string, ...args: readonly unknown[]) => boolean,
  ) =>
  (code: number, stdoutText = "", stderrText = ""): void => {
    if (stdoutText.length > 0) {
      stdout.emit("data", Buffer.from(stdoutText));
    }
    if (stderrText.length > 0) {
      stderr.emit("data", Buffer.from(stderrText));
    }
    emit("close", code, null);
  };

export const createFakeChild = (): FakeChild => {
  const emitter = new EventEmitter();
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const write = vi.fn<FakeStdinWrite>(stdinWrite);
  const end = vi.fn<FakeEnd>(() => undefined);
  const stdinOn = vi.fn<FakeStdinOn>(() => undefined);
  const kill = vi.fn<FakeKill>(() => true);
  const emit = (event: string, ...args: readonly unknown[]): boolean =>
    emitter.emit(event, ...args);
  return {
    stdin: { write, end, on: stdinOn },
    stdout,
    stderr,
    get stdinBuf(): readonly string[] {
      return write.mock.calls.map(([chunk]) => chunk);
    },
    get kills(): readonly string[] {
      return kill.mock.calls.map(([signal]) => signal ?? "SIGTERM");
    },
    kill,
    on: emitter.on.bind(emitter),
    off: emitter.off.bind(emitter),
    emit,
    respond: createResponder(stdout, emit),
    finish: createFinisher(stdout, stderr, emit),
  };
};
