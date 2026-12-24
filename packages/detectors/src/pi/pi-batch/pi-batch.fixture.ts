import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DetectorInput, FileItem } from "@codescan/core";
import { afterEach, vi } from "vitest";

import type { FakeChild } from "../../shared/fake-child.fixture.js";
import { createFakeChild } from "../../shared/fake-child.fixture.js";
import type { PiSpawnFn } from "../pi.adapter.js";
import { piBatchSkillPath, piProfileDir } from "../pi.adapter.js";
import { PI_MAX_FILE_BYTES } from "../pi-domain-hint/pi.constants.js";
import { TEST_PI_PROVIDER } from "../pi-provider.fixture.js";
import type { PiBatchPorts } from "./pi-batch.js";

/** Hex digits of a SHA-256 digest. */
const SHA256_LENGTH = 64;

export type { FakeChild };
export { createFakeChild };

const scratchDirs = vi.fn<(dir: string) => void>();

export const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "pi-batch-test-"));
  scratchDirs(dir);
  return dir;
};

export const item = (text: string, path = "a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(SHA256_LENGTH),
  sizeBytes: text.length,
  text,
});

export const input = (item: FileItem, signal?: AbortSignal): DetectorInput => ({
  item,
  signal: signal ?? new AbortController().signal,
});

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
  vi.fn<PiSpawnFn>(() => {
    const child = createFakeChild();
    child.respond(stdout, code);
    return child;
  });

export const portsFor = (spawn: PiSpawnFn, over: Partial<PiBatchPorts> = {}): PiBatchPorts => ({
  scanFile: vi.fn(() =>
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
  maxFileBytes: PI_MAX_FILE_BYTES,
  modelLimits: () => Promise.resolve({}),
  version: "pi@0.7.0:test+batch",
  ...over,
});

export const registerCleanup = (): void => {
  afterEach(() => {
    scratchDirs.mock.calls.forEach(([dir]) => {
      rmSync(dir, { recursive: true, force: true });
    });
    scratchDirs.mockClear();
  });
};
