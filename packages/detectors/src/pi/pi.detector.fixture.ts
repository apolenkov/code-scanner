import { EventEmitter } from "node:events";

import type { DetectorInput, FileItem } from "@codescan/core";
import { vi } from "vitest";

import type { PiChildLike } from "./pi.adapter.js";
import type { PiDetectorOptions } from "./pi.detector.js";
import { createPiDetector } from "./pi.detector.js";
import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";

export const item = (text: string, path = "src/a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(64),
  sizeBytes: text.length,
  text,
});

export const input = (item: FileItem): DetectorInput => ({
  item,
  signal: new AbortController().signal,
});

export class FakeChild extends EventEmitter implements PiChildLike {
  readonly stdinBuf: string[] = [];
  readonly kills: string[] = [];
  stdin = {
    write: (chunk: string) => {
      this.stdinBuf.push(chunk);
    },
    end: () => undefined,
  };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.kills.push(signal);
    return true;
  }
  respond(stdout: string, code = 0): void {
    queueMicrotask(() => {
      this.stdout.emit("data", Buffer.from(stdout));
      this.emit("close", code, null);
    });
  }
}

export const verdictJsonl = (
  verdict: unknown,
  stopReason = "stop",
  usage: Readonly<Record<string, unknown>> = { input: 100, output: 20 },
): string =>
  JSON.stringify({
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: JSON.stringify(verdict) }],
      model: "gateway/model-a",
      usage,
      stopReason,
    },
  });

export const verdict = (findings: unknown[]): { findings: unknown[] } => ({
  findings,
});

export const fakeSpawnResponding = (stdout: string, code = 0) =>
  // respond inside the factory: queueMicrotask must fire AFTER
  // runPiProcess has attached its listeners (an await precedes spawn).
  vi.fn(() => {
    const child = new FakeChild();
    child.respond(stdout, code);
    return child;
  });

export const detector = (over: Partial<PiDetectorOptions> = {}) =>
  createPiDetector({ provider: TEST_PI_PROVIDER, ...over });

export const sequenceSpawn = (...responses: readonly [string, number?][]) => {
  let call = 0;
  return vi.fn(() => {
    const child = new FakeChild();
    const [stdout, code = 0] = responses[
      Math.min(call, responses.length - 1)
    ] ?? ["", 0];
    call += 1;
    child.respond(stdout, code);
    return child;
  });
};
// 30 lines (~504 estimated tokens), a planted name in the first, the
// middle and the last line; windowTokens 190 splits it into three
// windows (asserted below).
export const WINDOWED = Array.from({ length: 30 }, (_, index) => {
  const line = index + 1;
  if (line === 1) return "// Автор: Иван Петров";
  if (line === 15) return "// Ревью: Пётр Сидоров";
  if (line === 30) return "// Правки: Анна Кузнецова";
  return `const value${line} = ${line}; // filler to fill the window`;
}).join("\n");
export const stdinOf = (
  spawn: ReturnType<typeof vi.fn>,
  call: number,
): string => (spawn.mock.results[call]?.value as FakeChild).stdinBuf.join("");
