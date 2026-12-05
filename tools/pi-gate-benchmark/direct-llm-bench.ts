/// <reference types="node" />

// ADR 0020: Kev gate + direct model request against Pi, on the
// ADR 0019 corpus and method (seed 2301, 100 files, batches of 5, 3
// rounds, sequential calls). Four arms per round: Pi and direct, each on
// all files and on the files Kev lets through.
//
//   pnpm build && LLM_API_KEY=… pnpm exec tsx \
//     tools/pi-gate-benchmark/direct-llm-bench.ts --out DIR \
//     [--gate-url http://127.0.0.1:8010] [--threshold 0.2] [--rounds 3]

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import {
  type PiBatchEntry,
  piBatchSkillPath,
  verifyBatchMember,
} from "@codescan/detectors";

import {
  callDirectBatch,
  probeKev,
  skillBodyOf,
  splitByGate,
  type Usage,
} from "./direct-llm.js";
import { scoreCorpus } from "./gate-score.js";
import { generateCorpus } from "./generate.js";
import { piCall } from "./pi-batch-call.js";

const BATCH = 5;
const GATE_CONCURRENCY = 4;
const KEV_MODEL = "kev-latest";
const MS_PER_S = 1000;

type Arm = "pi-all" | "direct-all" | "pi-gated" | "direct-gated";
const ARMS: readonly Arm[] = [
  "pi-all",
  "direct-all",
  "pi-gated",
  "direct-gated",
];

interface Call {
  readonly arm: Arm;
  readonly round: number;
  readonly batch: number;
  readonly ms: number;
  readonly usage: Usage;
  readonly code: string | undefined;
  /** Per member path: verified findings > 0. Empty when the call failed. */
  readonly flagged: Readonly<Record<string, boolean>>;
}

const chunk = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) =>
    items.slice(i * BATCH, i * BATCH + BATCH),
  );

const flagMembers = (
  entries: readonly PiBatchEntry[],
  paths: readonly string[],
  texts: readonly string[],
): Record<string, boolean> =>
  Object.fromEntries(
    entries.flatMap((entry) => {
      const path = paths[entry.file - 1];
      const text = texts[entry.file - 1] ?? "";
      return path === undefined
        ? []
        : [[path, verifyBatchMember(entry, text, texts).verified.length > 0]];
    }),
  );

interface GateRun {
  readonly round: number;
  readonly ms: number;
  readonly skipped: number;
  readonly failOpen: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly errors: number;
  readonly skippedByBucket: Record<string, number>;
  readonly scores: Record<string, number>;
}

interface Corpus {
  readonly repoDir: string;
  readonly paths: readonly string[];
  readonly buckets: ReadonlyMap<string, string>;
  readonly texts: ReadonlyMap<string, string>;
  readonly labels: readonly unknown[];
}

const review = async (
  arm: Arm,
  round: number,
  files: readonly string[],
  corpus: Corpus,
  skillBody: string,
): Promise<Call[]> => {
  const calls: Call[] = [];
  for (const [batch, group] of chunk(files).entries()) {
    const texts = group.map((p) => corpus.texts.get(p) ?? "");
    const started = performance.now();
    const result = arm.startsWith("pi")
      ? await piCall(texts)
      : await callDirectBatch(texts, { skillBody, env: process.env });
    const ms = performance.now() - started;
    const entries = "entries" in result ? result.entries : undefined;
    const code = "code" in result ? result.code : undefined;
    calls.push({
      arm,
      round,
      batch,
      ms,
      usage: result.usage ?? { input: 0, output: 0 },
      code,
      flagged: entries === undefined ? {} : flagMembers(entries, group, texts),
    });
    process.stdout.write(
      `${arm} r${round} b${batch} ${(ms / MS_PER_S).toFixed(1)}s ${code ?? "ok"}\n`,
    );
  }
  return calls;
};

const gateRound = async (
  round: number,
  gateUrl: string,
  kevUp: boolean,
  threshold: number,
  corpus: Corpus,
): Promise<{ run: GateRun; pass: readonly string[] }> => {
  const started = performance.now();
  const scoring = kevUp
    ? await scoreCorpus(
        gateUrl,
        KEV_MODEL,
        corpus.repoDir,
        corpus.paths,
        GATE_CONCURRENCY,
        () => undefined,
      )
    : undefined;
  const ms = performance.now() - started;
  const split = splitByGate(corpus.paths, scoring?.scores, threshold);
  const skippedByBucket: Record<string, number> = {};
  for (const p of split.skipped) {
    const bucket = corpus.buckets.get(p) ?? "?";
    skippedByBucket[bucket] = (skippedByBucket[bucket] ?? 0) + 1;
  }
  return {
    pass: split.pass,
    run: {
      round,
      ms,
      skipped: split.skipped.length,
      failOpen: split.failOpen,
      inputTokens: scoring?.inputTokens ?? 0,
      outputTokens: scoring?.outputTokens ?? 0,
      errors: scoring?.errors ?? 0,
      skippedByBucket,
      scores: Object.fromEntries(scoring?.scores ?? []),
    },
  };
};

const loadCorpus = async (
  out: string,
  seed: number,
  count: number,
): Promise<Corpus> => {
  const generated = await generateCorpus({
    outDir: join(out, "corpus"),
    seed,
    count,
  });
  const paths = generated.labels.map((row) => row.path);
  const texts = new Map<string, string>(
    await Promise.all(
      paths.map(async (p): Promise<[string, string]> => [
        p,
        await readFile(join(generated.repoDir, p), "utf8"),
      ]),
    ),
  );
  return {
    repoDir: generated.repoDir,
    paths,
    texts,
    buckets: new Map(generated.labels.map((row) => [row.path, row.bucket])),
    labels: generated.labels,
  };
};

const readOptions = (argv: readonly string[]) => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      out: { type: "string" },
      "gate-url": { type: "string", default: "http://127.0.0.1:8010" },
      threshold: { type: "string", default: "0.2" },
      rounds: { type: "string", default: "3" },
      count: { type: "string", default: "100" },
      seed: { type: "string", default: "2301" },
    },
  });
  return values;
};

export const main = async (argv: readonly string[]): Promise<void> => {
  const values = readOptions(argv);
  if (values.out === undefined) throw new Error("--out is required");
  const threshold = Number(values.threshold);
  const rounds = Number(values.rounds);
  const gateUrl = values["gate-url"];
  await mkdir(values.out, { recursive: true });
  const corpus = await loadCorpus(
    values.out,
    Number(values.seed),
    Number(values.count),
  );
  const skillBody = skillBodyOf(await readFile(piBatchSkillPath(), "utf8"));
  const kevUp = await probeKev(gateUrl);
  const calls: Call[] = [];
  const gateRuns: GateRun[] = [];
  for (let round = 1; round <= rounds; round += 1) {
    const gate = await gateRound(round, gateUrl, kevUp, threshold, corpus);
    gateRuns.push(gate.run);
    // Pair order alternates per round, like in the direct-vs-pi measurement.
    const order = round % 2 === 1 ? [...ARMS] : [...ARMS].reverse();
    for (const arm of order) {
      const files = arm.endsWith("gated") ? gate.pass : corpus.paths;
      calls.push(...(await review(arm, round, files, corpus, skillBody)));
    }
  }
  const resultsPath = join(values.out, "results.json");
  await writeFile(
    resultsPath,
    JSON.stringify(
      { threshold, rounds, kevUp, labels: corpus.labels, gateRuns, calls },
      null,
      1,
    ),
  );
  process.stdout.write(`done -> ${resultsPath}\n`);
};

const isMain = ((): boolean => {
  const entry = process.argv[1];
  return typeof entry === "string" && entry.endsWith("direct-llm-bench.ts");
})();

if (isMain) await main(process.argv.slice(2));
