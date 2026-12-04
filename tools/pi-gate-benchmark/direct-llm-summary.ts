/// <reference types="node" />

// Markdown tables from direct-llm-bench.ts results.json:
//   pnpm exec tsx tools/pi-gate-benchmark/direct-llm-summary.ts DIR/results.json

import { readFileSync } from "node:fs";

interface Call {
  arm: string;
  round: number;
  ms: number;
  usage: { input: number; output: number };
  code?: string;
  flagged: Record<string, boolean>;
}
export interface Results {
  rounds: number;
  threshold: number;
  labels: { path: string; bucket: string }[];
  gateRuns: {
    ms: number;
    skipped: number;
    failOpen: number;
    inputTokens: number;
    outputTokens: number;
    skippedByBucket: Record<string, number>;
  }[];
  calls: Call[];
}

const MS = 1000;
const MEDIAN = 0.5;
const P90 = 0.9;
const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);
const pct = (values: number[], q: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return (
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
  );
};
const f = (n: number, d = 2): string => n.toFixed(d).replace(".", ",");
export const renderSummary = (results: Results, template: string): string => {
  const bucketOf = new Map(results.labels.map((l) => [l.path, l.bucket]));
  const total = (bucket: string): number =>
    results.labels.filter((l) => l.bucket === bucket).length;
  const gated = (arm: string): boolean => arm.endsWith("gated");

  const rows: string[] = [];
  for (const arm of ["pi-all", "direct-all", "pi-gated", "direct-gated"]) {
    const calls = results.calls.filter((c) => c.arm === arm);
    const ms = calls.map((c) => c.ms);
    const gateMs = gated(arm) ? sum(results.gateRuns.map((g) => g.ms)) : 0;
    const rate = (bucket: string): number =>
      sum(
        calls.flatMap((c) =>
          Object.entries(c.flagged)
            .filter(([p, v]) => v && bucketOf.get(p) === bucket)
            .map(() => 1),
        ),
      ) /
      (total(bucket) * results.rounds);
    const reviewed =
      sum(calls.map((c) => Object.keys(c.flagged).length)) / results.rounds;
    rows.push(
      `| ${arm} | ${calls.length} | ${calls.filter((c) => c.code !== undefined).length} | ${f(reviewed, 1)} | ${f(sum(ms) / MS / results.rounds, 1)} | ${f(gateMs / MS / results.rounds, 1)} | ${f((sum(ms) + gateMs) / MS / results.rounds, 1)} | ${f(sum(ms) / calls.length / MS)} | ${f(pct(ms, MEDIAN) / MS)} | ${f(pct(ms, P90) / MS)} | ${sum(calls.map((c) => c.usage.input))} | ${sum(calls.map((c) => c.usage.output))} | ${f(rate("sensitive"))} | ${f(rate("clean"))} | ${f(rate("borderline"))} |`,
    );
  }
  const g = results.gateRuns;
  return template
    .replaceAll("{{ROWS}}", rows.join("\n"))
    .replaceAll("{{THRESHOLD}}", String(results.threshold))
    .replaceAll("{{SKIPPED}}", g.map((x) => x.skipped).join("/"))
    .replaceAll(
      "{{BY_BUCKET}}",
      g.map((x) => JSON.stringify(x.skippedByBucket)).join(" "),
    )
    .replaceAll("{{FAIL_OPEN}}", g.map((x) => x.failOpen).join("/"))
    .replaceAll("{{GATE_MS}}", f(sum(g.map((x) => x.ms)) / g.length / MS, 1))
    .replaceAll("{{INPUT_TOKENS}}", String(sum(g.map((x) => x.inputTokens))))
    .replaceAll("{{OUTPUT_TOKENS}}", String(sum(g.map((x) => x.outputTokens))))
    .trimEnd();
};

export const main = (argv: readonly string[]): void => {
  const results = JSON.parse(readFileSync(argv[0] ?? "", "utf8")) as Results;
  const template = readFileSync(
    new URL("direct-llm-summary-template.md", import.meta.url),
    "utf8",
  );
  console.log(renderSummary(results, template));
};

const isMain = ((): boolean => {
  const entry = process.argv[1];
  return typeof entry === "string" && entry.endsWith("direct-llm-summary.ts");
})();

if (isMain) main(process.argv.slice(2));
