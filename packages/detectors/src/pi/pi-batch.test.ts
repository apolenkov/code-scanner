import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  DetectorInput,
  DetectorResult,
  FileItem,
  TokenUsage,
} from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PiChildLike, PiSpawnFn } from "./pi.adapter.js";
import { piBatchSkillPath, piProfileDir } from "./pi.adapter.js";
import type { PiBatchPorts } from "./pi-batch.js";
import { createPiBatchScan } from "./pi-batch.js";
import {
  estimateTokens,
  packBatchMembers,
  readPiModelLimits,
  splitUsage,
} from "./pi-batch-pack.js";
import { TEST_PI_PROVIDER } from "./pi-provider.fixture.js";

let scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  scratchDirs = [];
});

const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "pi-batch-test-"));
  scratchDirs.push(dir);
  return dir;
};

const item = (text: string, path = "a.ts"): FileItem => ({
  path,
  absPath: `/repo/${path}`,
  sha256: "x".repeat(64),
  sizeBytes: text.length,
  text,
});

const input = (item: FileItem, signal?: AbortSignal): DetectorInput => ({
  item,
  signal: signal ?? new AbortController().signal,
});

class FakeChild extends EventEmitter implements PiChildLike {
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

const batchJsonl = (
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

const spawnResponding = (stdout: string, code = 0): PiSpawnFn =>
  vi.fn(() => {
    const child = new FakeChild();
    child.respond(stdout, code);
    return child;
  });

const portsFor = (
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

describe("estimateTokens", () => {
  it("estimates text without digits at 3.5 characters per token plus 1.5 per line", () => {
    expect(estimateTokens("a".repeat(350))).toBe(102);
    expect(estimateTokens(`${"a".repeat(35)}\n${"b".repeat(35)}`)).toBe(23);
  });

  it("counts every ASCII digit as a token of its own", () => {
    expect(estimateTokens("7".repeat(350))).toBe(352);
    expect(estimateTokens(`${"a".repeat(35)}\n${"1".repeat(35)}`)).toBe(48);
  });
});

describe("readPiModelLimits", () => {
  // The bundled models.json is a template of one model; its geometry applies
  // to whichever model id the configuration names.
  const writeProfile = (dir: string, models: unknown): void => {
    writeFileSync(join(dir, "settings.json"), JSON.stringify({}));
    writeFileSync(
      join(dir, "models.json"),
      JSON.stringify({ providers: { template: { models } } }),
    );
  };

  it("reads contextWindow and maxTokens of the configured model", async () => {
    const dir = scratch();
    writeProfile(dir, [{ id: "model", contextWindow: 8000, maxTokens: 2000 }]);
    await expect(readPiModelLimits(dir, TEST_PI_PROVIDER)).resolves.toEqual({
      contextWindow: 8000,
      maxTokens: 2000,
    });
  });

  it("returns {} for a malformed shape, malformed JSON or a missing file", async () => {
    const dir = scratch();
    writeProfile(dir, [{ id: "model", contextWindow: 8000 }]);
    await expect(readPiModelLimits(dir, TEST_PI_PROVIDER)).resolves.toEqual({
      contextWindow: 8000,
    });
    writeProfile(dir, []);
    await expect(readPiModelLimits(dir, TEST_PI_PROVIDER)).resolves.toEqual({});
    writeFileSync(join(dir, "models.json"), "{not json");
    await expect(readPiModelLimits(dir, TEST_PI_PROVIDER)).resolves.toEqual({});
    await expect(
      readPiModelLimits(join(dir, "missing"), TEST_PI_PROVIDER),
    ).resolves.toEqual({});
  });
});

describe("packBatchMembers", () => {
  const limits = { maxFiles: 5, maxInputTokens: 6000 };

  it("packs members greedily in input order", () => {
    expect(packBatchMembers([100, 200, 300], limits)).toEqual([[0, 1, 2]]);
  });

  it("splits at the configured input budget", () => {
    expect(packBatchMembers([2000, 2000, 2000, 2000], limits)).toEqual([
      [0, 1, 2],
      [3],
    ]);
  });

  it("caps a sub-batch at min(maxFiles, floor(0.9*maxTokens/750))", () => {
    expect(packBatchMembers([10, 10, 10], { ...limits, maxFiles: 2 })).toEqual([
      [0, 1],
      [2],
    ]);
    expect(
      packBatchMembers([10, 10, 10], { ...limits, maxTokens: 1500 }),
    ).toEqual([[0], [1], [2]]);
  });

  it("sends a member over half the input budget solo", () => {
    expect(packBatchMembers([4000, 100, 100], limits)).toEqual([[0], [1, 2]]);
  });

  it("shrinks the input ceiling with the model's context window", () => {
    // contextWindow 20 000 → ceiling(k) = 20 000 − 1 235 − k·750 − 1 000;
    // ceiling(2) ≈ 16 015 > 6 000, so the configured budget still binds.
    const windowed = { ...limits, contextWindow: 20_000, maxTokens: 10_000 };
    expect(packBatchMembers([2000, 2000, 2000, 2000], windowed)).toEqual([
      [0, 1, 2],
      [3],
    ]);
    // A small window tightens the ceiling below the configured budget.
    const tight = { ...limits, contextWindow: 9000, maxTokens: 10_000 };
    // ceiling(k) = 9 000 − 1 235 − k·750 − 450 → ceiling(2) = 5 815
    expect(packBatchMembers([2000, 2000, 2000], tight)).toEqual([[0, 1], [2]]);
  });

  it("is deterministic for identical input", () => {
    const ests = [100, 4000, 100, 100];
    expect(packBatchMembers(ests, limits)).toEqual(
      packBatchMembers(ests, limits),
    );
  });
});

describe("splitUsage", () => {
  it("splits evenly and assigns the remainder to the first member", () => {
    expect(splitUsage({ input: 9000, output: 2100 }, 3)).toEqual([
      { input: 3000, output: 700 },
      { input: 3000, output: 700 },
      { input: 3000, output: 700 },
    ]);
    expect(splitUsage({ input: 9001, output: 2102 }, 2)).toEqual([
      { input: 4501, output: 1051 },
      { input: 4500, output: 1051 },
    ]);
  });
});

describe("createPiBatchScan", () => {
  it("covers two small files with one batch call and per-file results", async () => {
    const answer = {
      files: [
        {
          file: 1,
          findings: [
            {
              kind: "person-name",
              line: 1,
              excerpt: "Иван Петров",
              rationale: "employee name",
            },
          ],
        },
        { file: 2, findings: [] },
      ],
    };
    const spawn = spawnResponding(batchJsonl(answer));
    const scanBatch = createPiBatchScan(portsFor(spawn));
    const inputs = [
      input(item("// Автор: Иван Петров\nconst a = 1;")),
      input(item("const b = 2;")),
    ];
    const results = await scanBatch(inputs);
    expect(results).toHaveLength(2);
    expect(spawn).toHaveBeenCalledTimes(1);
    const child = vi.mocked(spawn).mock.results[0]?.value as FakeChild;
    const stdin = child.stdinBuf.join("");
    expect(stdin.startsWith("/skill:code-secret-scan-batch ")).toBe(true);
    expect(stdin).toContain("<<<CODE-SCAN-FILE-BEGIN 1>>>");
    expect(stdin).toContain("<<<CODE-SCAN-FILE-END 1>>>");
    expect(stdin).toContain("<<<CODE-SCAN-FILE-BEGIN 2>>>");
    expect(stdin).toContain("1\t// Автор: Иван Петров");
    const [first, second] = results;
    if (first?.status !== "ok" || second?.status !== "ok") {
      throw new Error("expected ok results");
    }
    expect(first.findings).toHaveLength(1);
    expect(first.findings[0]).toMatchObject({
      kind: "person-name",
      span: { startLine: 1, endLine: 1 },
      detectorVersion: "pi@0.7.0:test+batch",
    });
    expect(second.findings).toEqual([]);
  });

  it("splits usage evenly with the remainder and the batch attempt on the first member", async () => {
    const answer = {
      files: [
        { file: 1, findings: [] },
        { file: 2, findings: [] },
        { file: 3, findings: [] },
      ],
    };
    const spawn = spawnResponding(
      batchJsonl(answer, { input: 9000, output: 2100 }),
    );
    const scanBatch = createPiBatchScan(portsFor(spawn));
    const results = await scanBatch([
      input(item("a")),
      input(item("b")),
      input(item("c")),
    ]);
    expect(
      results.map((r) => (r.status === "ok" ? r.usage : undefined)),
    ).toEqual([
      { input: 3000, output: 700, attempts: 1 },
      { input: 3000, output: 700, attempts: 0 },
      { input: 3000, output: 700, attempts: 0 },
    ]);
  });

  it("keeps the remainder of an uneven split on the first member", async () => {
    const answer = {
      files: [
        { file: 1, findings: [] },
        { file: 2, findings: [] },
      ],
    };
    const spawn = spawnResponding(
      batchJsonl(answer, { input: 9001, output: 2101 }),
    );
    const scanBatch = createPiBatchScan(portsFor(spawn));
    const results = await scanBatch([input(item("a")), input(item("b"))]);
    expect(
      results.map((r) => (r.status === "ok" ? r.usage : undefined)),
    ).toEqual([
      { input: 4501, output: 1051, attempts: 1 },
      { input: 4500, output: 1050, attempts: 0 },
    ]);
  });

  it("loads the batch skill through the same spawn contract", async () => {
    const spawn = spawnResponding(
      batchJsonl({ files: [{ file: 1, findings: [] }] }),
    );
    const scanBatch = createPiBatchScan(portsFor(spawn));
    await scanBatch([input(item("a")), input(item("b"))]);
    const args = vi.mocked(spawn).mock.calls[0]?.[1] ?? [];
    const skillFlag = args.indexOf("--skill");
    expect(args[skillFlag + 1]).toMatch(/code-secret-scan-batch\.md$/);
    expect(args).toContain("--no-skills");
    expect(args).not.toContain("--append-system-prompt");
  });

  it("diagnoses an excerpt quoted verbatim from another member", async () => {
    const memberOne = "// Автор: Иван Петров\nconst a = 1;";
    const answer = {
      files: [
        { file: 1, findings: [] },
        {
          file: 2,
          findings: [
            {
              kind: "person-name",
              line: 1,
              excerpt: "const b = 2;",
              rationale: "checked",
            },
            {
              kind: "person-name",
              line: 1,
              excerpt: "Иван Петров",
              rationale: "belongs to file 1",
            },
          ],
        },
      ],
    };
    const spawn = spawnResponding(batchJsonl(answer));
    const scanBatch = createPiBatchScan(portsFor(spawn));
    const results = await scanBatch([
      input(item(memberOne)),
      input(item("const b = 2;\nconst c = 3;")),
    ]);
    const second = results[1];
    if (second?.status !== "ok") throw new Error("expected ok");
    expect(second.findings).toHaveLength(1);
    expect(second.diagnostics?.map((d) => d.code).sort()).toEqual([
      "pi-batch-misattributed",
      "pi-excerpt-dropped",
    ]);
    expect(JSON.stringify(second.diagnostics)).not.toContain("Иван");
  });

  it("sends an over-budget member through the ordinary path while the rest batch", async () => {
    const big = "x".repeat(11_000);
    const answer = {
      files: [
        { file: 1, findings: [] },
        { file: 2, findings: [] },
      ],
    };
    const spawn = spawnResponding(batchJsonl(answer));
    const scanFile = vi.fn((_input: DetectorInput) =>
      Promise.resolve({
        status: "skipped" as const,
        reason: "pi-file-too-large",
      }),
    );
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const inputs = [
      input(item(big)),
      input(item("const b = 2;")),
      input(item("const c = 3;")),
    ];
    const results = await scanBatch(inputs);
    expect(scanFile).toHaveBeenCalledTimes(1);
    expect(vi.mocked(scanFile).mock.calls[0]?.[0].item.text).toBe(big);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(results[0]?.status).toBe("skipped");
    expect(results[1]?.status).toBe("ok");
    expect(results[2]?.status).toBe("ok");
  });

  it("handles a single input and an empty member through the ordinary path", async () => {
    const spawn = spawnResponding(batchJsonl({ files: [] }));
    const scanFile = vi.fn((_input: DetectorInput) =>
      Promise.resolve({
        status: "ok" as const,
        findings: [],
        usage: { input: 10, output: 2, attempts: 1 },
      }),
    );
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const alone = await scanBatch([input(item("const a = 1;"))]);
    expect(alone).toHaveLength(1);
    expect(scanFile).toHaveBeenCalledTimes(1);
    expect(spawn).not.toHaveBeenCalled();
    const mixed = await scanBatch([input(item("")), input(item("x"))]);
    expect(scanFile).toHaveBeenCalledTimes(3);
    expect(spawn).not.toHaveBeenCalled();
    expect(mixed).toHaveLength(2);
  });
});

const usageOf = (result: DetectorResult | undefined): TokenUsage | undefined =>
  result !== undefined && result.status !== "skipped"
    ? result.usage
    : undefined;

describe("createPiBatchScan — package fallback", () => {
  const fallbackByPath = (
    byPath: Readonly<Record<string, TokenUsage>>,
  ): PiBatchPorts["scanFile"] =>
    vi.fn((input: DetectorInput) => {
      const usage = byPath[input.item.path];
      return Promise.resolve({
        status: "ok" as const,
        findings: [],
        ...(usage === undefined ? {} : { usage }),
      });
    });

  it("re-checks every member per file on uncovered file numbers, tagging each", async () => {
    // `file: 9` cannot belong to a two-member sub-batch — invalid coverage.
    const spawn = spawnResponding(
      batchJsonl({ files: [{ file: 9, findings: [] }] }),
    );
    const scanFile = fallbackByPath({
      "a.ts": { input: 10, output: 2, attempts: 1 },
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a", "a.ts")),
      input(item("b", "b.ts")),
    ]);
    // The package call itself is never retried.
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(scanFile).toHaveBeenCalledTimes(2);
    for (const result of results) {
      expect(result.status).toBe("ok");
      if (result.status !== "ok") continue;
      expect(result.diagnostics).toEqual([
        {
          code: "pi-batch-fallback",
          message: "package call failed; the file was re-checked per file",
        },
      ]);
    }
    // The spent batch usage lands wholly on the first member, its own
    // fallback usage sums on top; attempts = batch call + own calls.
    expect(usageOf(results[0])).toEqual({
      input: 9010,
      output: 2102,
      attempts: 2,
    });
    expect(usageOf(results[1])).toEqual({
      input: 20,
      output: 4,
      attempts: 1,
    });
  });

  it("matches the spec accounting example: attempts 2/2/1, tokens 12 100/3 900", async () => {
    const spawn = spawnResponding(batchJsonl("not a batch verdict"));
    const scanFile = fallbackByPath({
      "a.ts": { input: 1000, output: 600, attempts: 1 },
      "b.ts": { input: 1200, output: 700, attempts: 2 },
      "c.ts": { input: 900, output: 500, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a", "a.ts")),
      input(item("b", "b.ts")),
      input(item("c", "c.ts")),
    ]);
    expect(results.map(usageOf)).toEqual([
      { input: 10_000, output: 2700, attempts: 2 },
      { input: 1200, output: 700, attempts: 2 },
      { input: 900, output: 500, attempts: 1 },
    ]);
    // piAttempts equivalent: 1 package + 1+2+1 fallback invocations.
    const attempts = results.reduce(
      (sum, r) => sum + (usageOf(r)?.attempts ?? 0),
      0,
    );
    expect(attempts).toBe(5);
    const tokens = results.reduce(
      (sum, r) => ({
        input: sum.input + (usageOf(r)?.input ?? 0),
        output: sum.output + (usageOf(r)?.output ?? 0),
      }),
      { input: 0, output: 0 },
    );
    expect(tokens).toEqual({ input: 12_100, output: 3900 });
  });

  it.each([
    ["a nonzero process exit", batchJsonl({ files: [] }), 2],
    ["a missing message", "", 0],
    [
      "an abnormal stop reason",
      batchJsonl({ files: [] }, undefined, "length"),
      0,
    ],
  ])("falls back per file on %s", async (_label, stdout, code) => {
    const spawn = spawnResponding(stdout, code);
    const scanFile = fallbackByPath({
      "a.ts": { input: 10, output: 2, attempts: 1 },
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a", "a.ts")),
      input(item("b", "b.ts")),
    ]);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(scanFile).toHaveBeenCalledTimes(2);
    for (const result of results) {
      expect(result.status).toBe("ok");
      if (result.status !== "ok") continue;
      expect(result.diagnostics?.map((d) => d.code)).toContain(
        "pi-batch-fallback",
      );
    }
  });

  it("falls back the whole sub-batch when one member is unverifiable", async () => {
    const answer = {
      files: [
        {
          file: 1,
          findings: [
            {
              kind: "person-name",
              line: 1,
              excerpt: "text that is nowhere",
              rationale: "r",
            },
          ],
        },
        { file: 2, findings: [] },
      ],
    };
    const spawn = spawnResponding(batchJsonl(answer));
    const scanFile = fallbackByPath({
      "a.ts": { input: 10, output: 2, attempts: 1 },
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a", "a.ts")),
      input(item("b", "b.ts")),
    ]);
    expect(scanFile).toHaveBeenCalledTimes(2);
    for (const result of results) {
      expect(result.status).toBe("ok");
      if (result.status !== "ok") continue;
      expect(result.diagnostics?.map((d) => d.code)).toContain(
        "pi-batch-fallback",
      );
    }
  });

  it("marks members pi-scan-aborted and starts nothing once aborted", async () => {
    const controller = new AbortController();
    const spawn: PiSpawnFn = vi.fn(() => new FakeChild()); // never finishes
    const scanFile = fallbackByPath({});
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const pending = scanBatch([
      input(item("a"), controller.signal),
      input(item("b"), controller.signal),
    ]);
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    controller.abort();
    const results = await pending;
    expect(scanFile).not.toHaveBeenCalled();
    for (const result of results) {
      expect(result).toEqual({ status: "skipped", reason: "pi-scan-aborted" });
    }
  });

  it("a pre-aborted member is skipped without reaching scanFile", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = spawnResponding(
      batchJsonl({ files: [{ file: 1, findings: [] }] }),
    );
    const scanFile = fallbackByPath({
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a"), controller.signal),
      input(item("b", "b.ts")),
    ]);
    expect(spawn).not.toHaveBeenCalled();
    expect(scanFile).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual({
      status: "skipped",
      reason: "pi-scan-aborted",
    });
    expect(results[1]?.status).toBe("ok");
  });
});
