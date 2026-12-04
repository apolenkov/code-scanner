import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { main, renderSummary, type Results } from "./direct-llm-summary.js";

const TEMPLATE =
  "{{ROWS}}\nthr={{THRESHOLD}} skipped={{SKIPPED}} buckets={{BY_BUCKET}} open={{FAIL_OPEN}} ms={{GATE_MS}} in={{INPUT_TOKENS}} out={{OUTPUT_TOKENS}}\n\n";

const results: Results = {
  rounds: 2,
  threshold: 0.2,
  labels: [
    { path: "s1.ts", bucket: "sensitive" },
    { path: "s2.ts", bucket: "sensitive" },
    { path: "c1.ts", bucket: "clean" },
  ],
  gateRuns: [
    {
      ms: 2000,
      skipped: 1,
      failOpen: 0,
      inputTokens: 10,
      outputTokens: 2,
      skippedByBucket: { clean: 1 },
    },
    {
      ms: 4000,
      skipped: 2,
      failOpen: 1,
      inputTokens: 20,
      outputTokens: 4,
      skippedByBucket: {},
    },
  ],
  calls: [
    {
      arm: "pi-all",
      round: 1,
      ms: 1000,
      usage: { input: 100, output: 10 },
      flagged: { "s1.ts": true, "c1.ts": false },
    },
    {
      arm: "pi-all",
      round: 1,
      ms: 3000,
      usage: { input: 50, output: 5 },
      code: "pi-stop",
      flagged: {},
    },
    {
      arm: "direct-gated",
      round: 1,
      ms: 2000,
      usage: { input: 1, output: 1 },
      flagged: { "s1.ts": true, "s2.ts": true, "c1.ts": true },
    },
  ],
};

const rowOf = (summary: string, arm: string): string[] =>
  (summary.split("\n").find((line) => line.startsWith(`| ${arm} |`)) ?? "")
    .split("|")
    .map((cell) => cell.trim())
    .slice(1, -1);

describe("renderSummary", () => {
  const summary = renderSummary(results, TEMPLATE);

  it("aggregates calls, errors, timings, tokens and flag rates per arm", () => {
    // arm, calls, errors, files/round, review s/round, gate s/round, total,
    // mean, median, p90, in, out, sensitive, clean
    expect(rowOf(summary, "pi-all").slice(0, 14)).toEqual([
      "pi-all",
      "2",
      "1",
      "1,0",
      "2,0",
      "0,0",
      "2,0",
      "2,00",
      "3,00",
      "3,00",
      "150",
      "15",
      "0,25",
      "0,00",
    ]);
  });

  it("adds the summed gate time to gated arms only", () => {
    const gated = rowOf(summary, "direct-gated");
    expect(gated.slice(4, 7)).toEqual(["1,0", "3,0", "4,0"]);
    expect(gated.slice(12, 14)).toEqual(["0,50", "0,50"]);
  });

  it("fills every gate placeholder with per-round figures", () => {
    expect(summary).toContain(
      'thr=0.2 skipped=1/2 buckets={"clean":1} {} open=0/1 ms=3,0 in=30 out=6',
    );
    expect(summary).not.toContain("{{");
    expect(summary.endsWith("out=6")).toBe(true);
  });

  it("keeps an arm without calls from throwing", () => {
    expect(rowOf(summary, "pi-gated").slice(0, 3)).toEqual([
      "pi-gated",
      "0",
      "0",
    ]);
  });
});

describe("main", () => {
  let dir: string | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("prints the summary of a results file through the bundled template", async () => {
    dir = await mkdtemp(join(tmpdir(), "direct-llm-summary-"));
    const file = join(dir, "results.json");
    await writeFile(file, JSON.stringify(results));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    main([file]);
    expect(log).toHaveBeenCalledTimes(1);
    const printed = String(log.mock.calls[0]?.[0]);
    expect(printed).toContain("| pi-all | 2 | 1 |");
    expect(printed).toContain("Kev (порог 0.2)");
  });

  it("fails on a missing results file", () => {
    expect(() => main([])).toThrow();
  });

  it("runs on import when the entry script is direct-llm-summary.ts", async () => {
    dir = await mkdtemp(join(tmpdir(), "direct-llm-summary-entry-"));
    const file = join(dir, "results.json");
    await writeFile(file, JSON.stringify(results));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const savedArgv = process.argv;
    process.argv = [
      savedArgv[0] ?? "node",
      "/somewhere/direct-llm-summary.ts",
      file,
    ];
    try {
      vi.resetModules();
      await import("./direct-llm-summary.js");
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      process.argv = savedArgv;
    }
  });
});
