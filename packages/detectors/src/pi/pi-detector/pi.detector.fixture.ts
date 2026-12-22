import type { Detector, DetectorInput, FileItem } from "@codescan/core";
import type { Mock } from "vitest";
import { vi } from "vitest";

import type { FakeChild } from "../../shared/fake-child.fixture.js";
import { createFakeChild } from "../../shared/fake-child.fixture.js";
import type { PiSpawnFn } from "../pi.adapter.js";
import { TEST_PI_PROVIDER } from "../pi-provider.fixture.js";
import type { PiDetectorOptions } from "./pi.detector.js";
import { createPiDetector } from "./pi.detector.js";

/** Hex digits of a SHA-256 digest. */
const SHA256_LENGTH = 64;

/** Lines that name a person; the other lines are filler. */
const NAME_LINES = new Map(
  Object.entries({
    1: "// Автор: Иван Петров",
    15: "// Ревью: Пётр Сидоров",
    30: "// Правки: Анна Кузнецова",
  }),
);

export type { FakeChild };
export { createFakeChild };

export const item = (text: string, path = "src/a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(SHA256_LENGTH),
  sizeBytes: text.length,
  text,
});

export const input = (item: FileItem): DetectorInput => ({
  item,
  signal: new AbortController().signal,
});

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

// 30 lines (~504 estimated tokens), a planted name in the first, the
// middle and the last line; windowTokens 190 splits it into three
// windows (asserted in pi-windows tests).
export const WINDOWED = Array.from({ length: 30 }, (_, index) => {
  const line = String(index + 1);
  return NAME_LINES.get(line) ?? `const value${line} = ${line}; // filler to fill the window`;
}).join("\n");

export const stdinOf = (spawn: ReturnType<typeof vi.fn>, call: number): string =>
  (spawn.mock.results[call]?.value as FakeChild).stdinBuf.join("");

export const fakeSpawnResponding = (stdout: string, code = 0): Mock<PiSpawnFn> =>
  // respond inside the factory: queueMicrotask must fire AFTER
  // runPiProcess has attached its listeners (an await precedes spawn).
  vi.fn<PiSpawnFn>(() => {
    const child = createFakeChild();
    child.respond(stdout, code);
    return child;
  });

export const detector = (over: Partial<PiDetectorOptions> = {}): Detector =>
  createPiDetector({ provider: TEST_PI_PROVIDER, ...over });

export const sequenceSpawn = (...responses: readonly [string, number?][]): Mock<PiSpawnFn> => {
  const calls = vi.fn<() => number>();
  return vi.fn<PiSpawnFn>(() => {
    const child = createFakeChild();
    calls();
    const index = Math.min(calls.mock.calls.length - 1, responses.length - 1);
    const [stdout, code = 0] = responses[index] ?? ["", 0];
    child.respond(stdout, code);
    return child;
  });
};
