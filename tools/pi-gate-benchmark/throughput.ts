/// <reference types="node" />

// TASK-297 / ADR 0021: wall-clock throughput of Pi and direct paths on the
// 288.01 corpus (seed 2301, 100 files) at fixed concurrency, packed by the
// product packer. Arm order is shuffled per round; round 1 is a warm-up and
// is not counted. Reproduce with:
//
//   pnpm build && LLM_API_KEY=… pnpm exec tsx \
//     tools/pi-gate-benchmark/throughput.ts --out DIR [--conc 4] [--rounds 6]
//     [--arms pi-low,pi-off,primary-low,primary-none,comparison-none]

import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import {
  estimateTokens,
  packBatchMembers,
  type PiBatchEntry,
  piBatchSkillPath,
  verifyBatchMember,
} from "@codescan/detectors";

import { callDirectBatch, skillBodyOf, type Usage } from "./direct-llm.js";
import { generateCorpus } from "./generate.js";
import { piCall } from "./pi-batch-call.js";

const MS_PER_S = 1000;
const BATCH_FILES = 5;
const BATCH_TOKENS = 6000;
const LCG_MUL = 1_103_515_245;
const LCG_ADD = 12_345;
const LCG_MOD = 2_147_483_648;
const SHUFFLE_SEED = 7;

interface Outcome {
  readonly usage?: Usage;
  readonly code?: string;
  readonly entries?: readonly PiBatchEntry[];
}
type Runner = (texts: readonly string[], body: string) => Promise<Outcome>;

const direct =
  (
    modelEnv: "LLM_MODEL" | "LLM_COMPARISON_MODEL",
    effort: string,
    parity: "none" | "system" | "full" = "none",
  ): Runner =>
  async (texts, skillBody) => {
    const systemFile = process.env.PI_SYSTEM_FILE;
    const system =
      parity === "none" || systemFile === undefined
        ? undefined
        : await readFile(systemFile, "utf8");
    const r = await callDirectBatch(texts, {
      skillBody,
      env: process.env,
      model: process.env[modelEnv] ?? "",
      effort,
      ...(system === undefined ? {} : { system }),
      ...(parity === "full"
        ? {
            skillWrap: {
              name: "code-secret-scan-batch",
              location: piBatchSkillPath(),
            },
          }
        : {}),
    });
    if (r.ok) return { usage: r.usage, entries: r.entries };
    return {
      code: r.code,
      ...(r.usage === undefined ? {} : { usage: r.usage }),
    };
  };

const ARMS: Readonly<Record<string, Runner>> = {
  "pi-low": (texts) => piCall(texts, "low"),
  "pi-off": (texts) => piCall(texts, "off"),
  "primary-low": direct("LLM_MODEL", "low"),
  "primary-sys": direct("LLM_MODEL", "low", "system"),
  "primary-par": direct("LLM_MODEL", "low", "full"),
  "primary-none": direct("LLM_MODEL", "none"),
  "comparison-low": direct("LLM_COMPARISON_MODEL", "low"),
  "comparison-none": direct("LLM_COMPARISON_MODEL", "none"),
};

const loadAverage = (): string =>
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- fixed argv, no shell
  execFileSync("uptime", { encoding: "utf8" })
    .replace(/^.*load averages?: /u, "")
    .trim();

const shuffler = (seed: number) => {
  let state = seed;
  const next = (): number => {
    state = (state * LCG_MUL + LCG_ADD) % LCG_MOD;
    return state / LCG_MOD;
  };
  return <T>(items: readonly T[]): T[] =>
    items
      .map((item) => [next(), item] as const)
      .sort((a, b) => a[0] - b[0])
      .map((pair) => pair[1]);
};

interface ArmTotals {
  readonly latencies: number[];
  readonly flagged: Record<string, boolean>;
  readonly codes: string[];
  input: number;
  output: number;
}

interface Bench {
  readonly conc: number;
  readonly paths: readonly string[];
  readonly bucket: ReadonlyMap<string, string>;
  readonly texts: readonly string[];
  readonly skillBody: string;
  readonly groups: readonly (readonly number[])[];
}

const readOptions = (argv: readonly string[]) => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      out: { type: "string" },
      conc: { type: "string", default: "4" },
      rounds: { type: "string", default: "6" },
      arms: {
        type: "string",
        default: "pi-low,pi-off,primary-low,primary-none,comparison-none",
      },
    },
  });
  if (values.out === undefined) throw new Error("--out is required");
  const conc = Number(values.conc);
  if (!Number.isSafeInteger(conc) || conc < 1) {
    throw new Error("--conc must be a positive safe integer");
  }
  return {
    out: values.out,
    conc,
    rounds: Number(values.rounds),
    arms: values.arms.split(","),
  };
};

const loadBench = async (out: string, conc: number): Promise<Bench> => {
  await mkdir(out, { recursive: true });
  const gen = await generateCorpus({
    outDir: join(out, "corpus"),
    seed: 2301,
    count: 100,
  });
  const paths = gen.labels.map((row) => row.path);
  const texts = await Promise.all(
    paths.map((p) => readFile(join(gen.repoDir, p), "utf8")),
  );
  return {
    conc,
    paths,
    bucket: new Map(gen.labels.map((row) => [row.path, row.bucket])),
    texts,
    skillBody: skillBodyOf(await readFile(piBatchSkillPath(), "utf8")),
    groups: packBatchMembers(texts.map(estimateTokens), {
      maxFiles: BATCH_FILES,
      maxInputTokens: BATCH_TOKENS,
    }),
  };
};

const flagRate = (
  bench: Bench,
  flagged: Record<string, boolean>,
  name: string,
): number => {
  const files = bench.paths.filter((p) => bench.bucket.get(p) === name);
  return files.filter((p) => flagged[p] === true).length / files.length;
};

const runGroup = async (
  bench: Bench,
  run: Runner,
  group: readonly number[],
  totals: ArmTotals,
): Promise<void> => {
  const groupTexts = group.map((i) => bench.texts[i] ?? "");
  const t = performance.now();
  const result = await run(groupTexts, bench.skillBody);
  totals.latencies.push(performance.now() - t);
  totals.input += result.usage?.input ?? 0;
  totals.output += result.usage?.output ?? 0;
  if (result.entries === undefined) totals.codes.push(result.code ?? "unknown");
  for (const entry of result.entries ?? []) {
    const index = group[entry.file - 1];
    if (index === undefined) continue;
    totals.flagged[bench.paths[index] ?? ""] =
      verifyBatchMember(entry, groupTexts[entry.file - 1] ?? "", groupTexts)
        .verified.length > 0;
  }
};

const bucketStats = (bench: Bench, flagged: Record<string, boolean>) => ({
  missed: bench.paths.filter(
    (p) => bench.bucket.get(p) === "sensitive" && flagged[p] !== true,
  ),
  sensitive: flagRate(bench, flagged, "sensitive"),
  clean: flagRate(bench, flagged, "clean"),
  borderline: flagRate(bench, flagged, "borderline"),
});

const runArm = async (bench: Bench, arm: string, round: number) => {
  const run = ARMS[arm];
  if (run === undefined) throw new Error(`unknown arm ${arm}`);
  const totals: ArmTotals = {
    latencies: [],
    flagged: {},
    codes: [],
    input: 0,
    output: 0,
  };
  let cursor = 0;
  const loadBefore = loadAverage();
  const started = performance.now();
  const worker = async (): Promise<void> => {
    for (
      let group = bench.groups[cursor++];
      group;
      group = bench.groups[cursor++]
    ) {
      await runGroup(bench, run, group, totals);
    }
  };
  await Promise.all(Array.from({ length: bench.conc }, worker));
  totals.latencies.sort((a, b) => a - b);
  return {
    arm,
    round,
    conc: bench.conc,
    wallS: (performance.now() - started) / MS_PER_S,
    calls: bench.groups.length,
    errors: totals.codes.length,
    codes: totals.codes,
    maxCallS: (totals.latencies.at(-1) ?? 0) / MS_PER_S,
    input: totals.input,
    output: totals.output,
    ...bucketStats(bench, totals.flagged),
    loadBefore,
    loadAfter: loadAverage(),
  };
};

export const main = async (argv: readonly string[]): Promise<void> => {
  const options = readOptions(argv);
  const bench = await loadBench(options.out, options.conc);
  const shuffle = shuffler(SHUFFLE_SEED);
  const records: unknown[] = [];
  for (let round = 1; round <= options.rounds; round += 1) {
    for (const arm of shuffle(options.arms)) {
      const record = await runArm(bench, arm, round);
      records.push(record);
      process.stdout.write(`${JSON.stringify(record)}\n`);
      await writeFile(
        join(options.out, `throughput-c${options.conc}.json`),
        JSON.stringify(records),
      );
    }
  }
};

const isMain = ((): boolean => {
  const entry = process.argv[1];
  return typeof entry === "string" && entry.endsWith("throughput.ts");
})();

if (isMain) await main(process.argv.slice(2));
