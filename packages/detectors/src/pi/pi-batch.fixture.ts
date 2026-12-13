import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorInput, FileItem } from "@codescan/core";
import { afterEach, vi } from "vitest";

import type { PiChildLike, PiSpawnFn } from "./pi.adapter.js";
import { piBatchSkillPath, piProfileDir } from "./pi.adapter.js";
import type { PiBatchPorts } from "./pi-batch.js";
import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";

let scratchDirs: string[] = [];

export const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "pi-batch-test-"));
  scratchDirs.push(dir);
  return dir;
};

export const item = (text: string, path = "a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(64),
  sizeBytes: text.length,
  text,
});

export const input = (item: FileItem, signal?: AbortSignal): DetectorInput => ({
  item,
  signal: signal ?? new AbortController().signal,
});

export class FakeChild extends EventEmitter implements PiChildLike {
  readonly stdinBuf: string[] = [];
  stdin = {
    write: (chunk: string) => {
      this.stdinBuf.push(chunk);
    },
    end: () => undefined,
  };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill(): boolean {
    return true;
  }
  respond(stdout: string, code = 0): void {
    queueMicrotask(() => {
      if (stdout.length > 0) this.stdout.emit("data", Buffer.from(stdout));
      this.emit("close", code, null);
    });
  }
}

export const batchJsonl = (
  answer: unknown,
  usage: Readonly<Record<string, unknown>> = { input: 9000, output: 2100 },
  stopReason = "stop",
): string =>
  JSON.stringify({
    type: "message_end",
    message: {
      role: "assistant",
      content: [
        {
          type: "text",
          text: typeof answer === "string" ? answer : JSON.stringify(answer),
        },
      ],
      model: "gateway/model-a",
      usage,
      stopReason,
    },
  });

export const spawnResponding = (stdout: string, code = 0): PiSpawnFn =>
  vi.fn(() => {
    const child = new FakeChild();
    child.respond(stdout, code);
    return child;
  });

export const portsFor = (
  spawn: PiSpawnFn,
  over: Partial<PiBatchPorts> = {},
): PiBatchPorts => ({
  scanFile: vi.fn((_input: DetectorInput) =>
    Promise.resolve({
      status: "ok" as const,
      findings: [],
      usage: { input: 100, output: 20, attempts: 1 },
    }),
  ),
  batchContext: {
    timeoutMs: 5000,
    profileDir: piProfileDir(),
    skillPath: piBatchSkillPath(),
    provider: TEST_PI_PROVIDER,
    spawnImpl: spawn,
  },
  limits: { maxFiles: 5, maxInputTokens: 6000 },
  modelLimits: () => Promise.resolve({}),
  version: "pi@0.7.0:test+batch",
  ...over,
});
export const registerCleanup = (): void => {
  afterEach(() => {
    for (const dir of scratchDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    scratchDirs = [];
  });
};
