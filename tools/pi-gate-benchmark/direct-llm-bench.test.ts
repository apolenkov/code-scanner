import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

import { main } from "./direct-llm-bench.js";
import { piCall } from "./pi-batch-call.js";

// Pi is never started; the Kev gate and the model endpoint are a stubbed fetch.
vi.mock("./pi-batch-call.js", () => ({ piCall: vi.fn() }));

const COUNT = 12;
const BATCH = 5;
const BATCH_BEGIN = "<<<CODE-SCAN-FILE-BEGIN";

interface Call {
  arm: string;
  round: number;
  batch: number;
  code?: string;
  flagged: Record<string, boolean>;
}
interface Results {
  kevUp: boolean;
  rounds: number;
  gateRuns: {
    skipped: number;
    failOpen: number;
    inputTokens: number;
    outputTokens: number;
    scores: Record<string, number>;
  }[];
  calls: Call[];
}

const requestOf = (init: RequestInit | undefined): Record<string, unknown> =>
  JSON.parse(init?.body as string) as Record<string, unknown>;

// Model answer for a batch request: the members of the real package come
// after the last "file 1" marker (the skill body may mention markers too).
const batchAnswer = (init: RequestInit | undefined): Response => {
  const messages = requestOf(init).messages as { content: string }[];
  const content = messages.at(-1)?.content ?? "";
  const members = content.slice(content.lastIndexOf(`${BATCH_BEGIN} 1>>>`));
  const count = members.split(BATCH_BEGIN).length - 1;
  const files = Array.from({ length: count }, (_, i) => ({
    file: i + 1,
    findings: [],
  }));
  return Response.json({
    choices: [
      {
        message: { content: JSON.stringify({ files }) },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 11, completion_tokens: 2 },
  });
};

const stubFetch = (kevUp: boolean): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith("/v1/models")) {
        return Promise.resolve(
          new Response("{}", { status: kevUp ? 200 : 503 }),
        );
      }
      if (url.endsWith("/v1/systemone")) {
        const body = requestOf(init);
        const questions = Object.keys(body.questions as object);
        // Deterministic split: odd-length files look sensitive, even ones clean.
        const noul = String(body.state).length % 2 === 0 ? 0.05 : 0.9;
        return Promise.resolve(
          Response.json({
            answers: Object.fromEntries(questions.map((q) => [q, { noul }])),
            usage: { input_tokens: 4, output_tokens: 1 },
          }),
        );
      }
      if (url.endsWith("/chat/completions")) {
        return Promise.resolve(batchAnswer(init));
      }
      return Promise.reject(new Error(`unexpected request ${url}`));
    }),
  );
};

let dir: string;
let stdout: MockInstance<typeof process.stdout.write>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "direct-llm-bench-"));
  vi.stubEnv("LLM_API_KEY", "synthetic-test-key");
  vi.stubEnv("LLM_MODEL", "model-a");
  stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  // Pi flags the first non-blank line of the first member of every batch.
  vi.mocked(piCall).mockImplementation((texts) => {
    const line = (texts[0] ?? "").split("\n").findIndex((l) => l.trim() !== "");
    const excerpt = (texts[0] ?? "").split("\n")[line]?.trim() ?? "";
    return Promise.resolve({
      usage: { input: 5, output: 1 },
      entries: [
        ...texts.map((_, i) => ({
          file: i + 1,
          findings:
            i === 0 && line !== -1
              ? [
                  {
                    kind: "credential-secret" as const,
                    line: line + 1,
                    excerpt,
                    rationale: "synthetic",
                  },
                ]
              : [],
        })),
        // A stray entry beyond the batch must not create a path.
        { file: 99, findings: [] },
      ],
    });
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.mocked(piCall).mockReset();
  stdout.mockRestore();
  await rm(dir, { recursive: true, force: true });
});

const runBench = async (extra: string[] = []): Promise<Results> => {
  await main([
    "--out",
    dir,
    "--count",
    String(COUNT),
    "--seed",
    "7",
    "--rounds",
    "2",
    ...extra,
  ]);
  return JSON.parse(
    await readFile(join(dir, "results.json"), "utf8"),
  ) as Results;
};

describe("direct-llm-bench main", { timeout: 60_000 }, () => {
  it("runs four arms per round in alternating order and gates the pass set", async () => {
    stubFetch(true);
    const results = await runBench();
    expect(results.kevUp).toBe(true);
    expect(results.gateRuns).toHaveLength(2);
    for (const gate of results.gateRuns) {
      expect(Object.keys(gate.scores)).toHaveLength(COUNT);
      expect(gate.failOpen).toBe(0);
      expect(gate.inputTokens).toBe(4 * COUNT);
      expect(gate.outputTokens).toBe(COUNT);
    }
    const armsOf = (round: number): string[] => [
      ...new Set(
        results.calls.filter((c) => c.round === round).map((c) => c.arm),
      ),
    ];
    expect(armsOf(1)).toEqual([
      "pi-all",
      "direct-all",
      "pi-gated",
      "direct-gated",
    ]);
    expect(armsOf(2)).toEqual([
      "direct-gated",
      "pi-gated",
      "direct-all",
      "pi-all",
    ]);
    const batches = (arm: string, round: number): number =>
      results.calls.filter((c) => c.arm === arm && c.round === round).length;
    for (const round of [1, 2]) {
      const pass = COUNT - (results.gateRuns[round - 1]?.skipped ?? 0);
      expect(batches("pi-all", round)).toBe(Math.ceil(COUNT / BATCH));
      expect(batches("direct-all", round)).toBe(Math.ceil(COUNT / BATCH));
      expect(batches("pi-gated", round)).toBe(Math.ceil(pass / BATCH));
      expect(batches("direct-gated", round)).toBe(Math.ceil(pass / BATCH));
    }
    expect(stdout).toHaveBeenCalledWith(
      expect.stringMatching(/^done -> .*results\.json\n$/u),
    );
  });

  it("records verified Pi findings per path and direct answers without findings", async () => {
    stubFetch(true);
    const results = await runBench();
    const flags = (arm: string): boolean[] =>
      results.calls
        .filter((c) => c.arm === arm)
        .flatMap((c) => Object.values(c.flagged));
    expect(flags("pi-all").some(Boolean)).toBe(true);
    expect(flags("pi-all")).toHaveLength(COUNT * 2);
    expect(flags("direct-all")).toHaveLength(COUNT * 2);
    expect(flags("direct-all").some(Boolean)).toBe(false);
    expect(results.calls.every((c) => c.code === undefined)).toBe(true);
  });

  it("keeps a failed call as a code with no flagged members", async () => {
    stubFetch(true);
    vi.mocked(piCall).mockResolvedValue({
      usage: { input: 0, output: 0 },
      code: "pi-run-failed",
    });
    const results = await runBench();
    const pi = results.calls.filter((c) => c.arm.startsWith("pi"));
    expect(pi.length).toBeGreaterThan(0);
    expect(pi.every((c) => c.code === "pi-run-failed")).toBe(true);
    expect(pi.every((c) => Object.keys(c.flagged).length === 0)).toBe(true);
  });

  it("fails open when Kev is down: nothing scored, every file reaches the model", async () => {
    stubFetch(false);
    const results = await runBench();
    expect(results.kevUp).toBe(false);
    for (const gate of results.gateRuns) {
      expect(gate.skipped).toBe(0);
      expect(gate.failOpen).toBe(COUNT);
      expect(gate.scores).toEqual({});
      expect(gate.inputTokens).toBe(0);
    }
    const gated = results.calls.filter(
      (c) => c.arm === "pi-gated" && c.round === 1,
    );
    expect(gated).toHaveLength(Math.ceil(COUNT / BATCH));
  });

  it("requires --out", async () => {
    await expect(main([])).rejects.toThrow("--out is required");
  });

  it("runs on import when the entry script is direct-llm-bench.ts", async () => {
    const savedArgv = process.argv;
    process.argv = [savedArgv[0] ?? "node", "/somewhere/direct-llm-bench.ts"];
    try {
      vi.resetModules();
      await expect(import("./direct-llm-bench.js")).rejects.toThrow(
        "--out is required",
      );
    } finally {
      process.argv = savedArgv;
    }
  });
});
