/// <reference types="node" />

// Paired benchmark of the classifier gate in front of Pi: product scan
// without the gate (reference of confirmed Pi findings), product scan
// with the gate, direct gate scoring with the product protocol, metrics
// (filtered share, lost findings, AUC, distributions, usage) and the
// Russian evidence summary. One iteration per invocation; iterations
// accumulate in <work-dir>/iterations.jsonl.
//   tsx tools/pi-gate-benchmark/measure.ts [--work-dir D] [--threshold T]
//     [--seed S] [--count N] [--with-oss|--no-oss] [--label L]
//     [--gate-url U] [--gate-model M] [--gate-snapshot H]
//     [--evidence P] [--gate-concurrency C]

import {
  access,
  appendFile,
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type IterationRecord, renderEvidence } from "./evidence.js";
import { type GateScoring, scoreCorpus } from "./gate-score.js";
import { GENERATOR_VERSION } from "./generate.js";
import { buildRecord } from "./iteration-record.js";
import { defaultWorkDir, type Options, parseArgs } from "./measure-options.js";
import { lostFindingIds } from "./metrics.js";
import { benchPiProvider } from "./pi-batch-call.js";
import { prepareCorpus } from "./prepare-corpus.js";
import {
  type GateService,
  gitOut,
  readFindings,
  readGateService,
  readSummary,
  runPairedScans,
} from "./product-scan.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI_PATH = join(ROOT, "apps/cli/dist/apps/cli/src/cli.js");
const TEMPLATE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "evidence-template.md",
);

const PERCENT = 100;
const SHORT_DIGITS = 2;
const LONG_DIGITS = 3;
const PROGRESS_EVERY = 20;

const fixed2 = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(SHORT_DIGITS) : "n/a";

const fixed3 = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(LONG_DIGITS) : "n/a";

const parseIterationLine = (line: string): IterationRecord => {
  const parsed: unknown = JSON.parse(line) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("iterations.jsonl: bad row");
  }
  return parsed as IterationRecord;
};

const readExistingIterations = async (
  iterationsPath: string,
): Promise<readonly IterationRecord[]> =>
  readFile(iterationsPath, "utf8")
    .then((text) =>
      text
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map(parseIterationLine),
    )
    .catch(() => []);

const preflight = async (options: Options): Promise<GateService> => {
  await access(CLI_PATH).catch(() => {
    throw new Error(`built CLI missing at ${CLI_PATH}; run pnpm build first`);
  });
  // The key sits in the variable BENCH_PI_API_KEY_ENV names (a missing
  // BENCH_PI_* setting is reported by benchPiProvider).
  const keyVar = benchPiProvider().apiKeyEnv;
  if ((process.env[keyVar] ?? "").trim() === "") {
    throw new Error(`measure: ${keyVar} is not set (value never printed)`);
  }
  return readGateService(options.gateUrl, options.gateModel);
};

const printIteration = (record: IterationRecord, evidence: string): void => {
  const verdict = record.barTaken ? "TAKEN" : "NOT_TAKEN";
  const lines = [
    `[${record.label}] files=${record.trackedFiles} ` +
      `filtered=${record.notSelected} ` +
      `(${fixed2(record.filteredShare * PERCENT)}%) ` +
      `lost=${record.lostIds.length} ` +
      `(gate=${record.lostInFiltered} noise=${record.lostInChecked}) ` +
      `auc=${fixed3(record.aucValue)} bar=${verdict}`,
    `[${record.label}] pi baseline: calls=${record.baselineCalls} ` +
      `attempts=${record.baselineAttempts} in=${record.baselineIn} ` +
      `out=${record.baselineOut} findings=${record.baselineFindings}`,
    `[${record.label}] pi gated: calls=${record.gatedCalls} ` +
      `attempts=${record.gatedAttempts} in=${record.gatedIn} ` +
      `out=${record.gatedOut} findings=${record.gatedFindings}`,
    `[${record.label}] gate: calls=${record.gateCalls} in=${record.gateIn} ` +
      `out=${record.gateOut} errors=${record.gateErrors}`,
    `[${record.label}] evidence: ${evidence}`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  if (!record.barTaken) {
    process.stderr.write(
      `bar NOT_TAKEN: filtered=${fixed2(record.filteredShare * PERCENT)}% ` +
        `lost=${record.lostIds.length}\n`,
    );
  }
};

interface IterationDirs {
  readonly iterDir: string;
  readonly label: string;
  readonly iterationsPath: string;
  readonly existing: readonly IterationRecord[];
}

const setupIteration = async (options: Options): Promise<IterationDirs> => {
  const workDir =
    options.workDir === undefined
      ? await defaultWorkDir()
      : resolve(options.workDir);
  await mkdir(workDir, { recursive: true });
  const iterationsPath = join(workDir, "iterations.jsonl");
  const existing = await readExistingIterations(iterationsPath);
  const label = options.label ?? `iter-${existing.length + 1}`;
  const iterDir = join(workDir, label);
  await mkdir(iterDir, { recursive: true });
  return { iterDir, label, iterationsPath, existing };
};

const scorePrepared = async (
  options: Options,
  repoDir: string,
  tracked: readonly string[],
  label: string,
): Promise<GateScoring> => {
  process.stdout.write(
    `[${label}] direct gate scoring (${tracked.length} files)…\n`,
  );
  const scoring = await scoreCorpus(
    options.gateUrl,
    options.gateModel,
    repoDir,
    tracked,
    options.gateConcurrency,
    (done, total) => {
      if (done % PROGRESS_EVERY === 0 || done === total) {
        process.stdout.write(`[${label}] scored ${done}/${total}\n`);
      }
    },
  );
  if (scoring.unscored.length > 0) {
    process.stderr.write(
      `[${label}] unscored files (fail-open, excluded from AUC): ` +
        `${scoring.unscored.join(", ")}\n`,
    );
  }
  return scoring;
};

const persistIteration = async (
  dirs: IterationDirs,
  options: Options,
  record: IterationRecord,
): Promise<void> => {
  await appendFile(dirs.iterationsPath, `${JSON.stringify(record)}\n`, "utf8");
  const template = await readFile(TEMPLATE_PATH, "utf8");
  await writeFile(
    options.evidence,
    renderEvidence(
      template,
      GENERATOR_VERSION,
      options.gateUrl,
      [...dirs.existing, record],
      record,
    ),
    "utf8",
  );
};

interface LoadedReports {
  readonly baseSummary: Awaited<ReturnType<typeof readSummary>>;
  readonly gatedSummary: Awaited<ReturnType<typeof readSummary>>;
  readonly baseFindings: Awaited<ReturnType<typeof readFindings>>;
  readonly gatedFindings: Awaited<ReturnType<typeof readFindings>>;
}

const loadReports = async (scans: {
  readonly baseDir: string;
  readonly gatedDir: string;
}): Promise<LoadedReports> => ({
  baseSummary: await readSummary(scans.baseDir),
  gatedSummary: await readSummary(scans.gatedDir),
  baseFindings: await readFindings(scans.baseDir),
  gatedFindings: await readFindings(scans.gatedDir),
});

const preflightWithSha = async (
  options: Options,
): Promise<{ readonly service: GateService; readonly productSha: string }> => ({
  service: await preflight(options),
  productSha: await gitOut(["rev-parse", "HEAD"], ROOT),
});

const finishIteration = async (
  dirs: IterationDirs,
  options: Options,
  record: IterationRecord,
): Promise<void> => {
  await persistIteration(dirs, options, record);
  printIteration(record, options.evidence);
};

const runScans = (
  dirs: IterationDirs,
  options: Options,
  repoDir: string,
): Promise<{ readonly baseDir: string; readonly gatedDir: string }> => {
  process.stdout.write(`[${dirs.label}] paired product scans…\n`);
  return runPairedScans({
    cliPath: CLI_PATH,
    repoDir,
    baseDir: join(dirs.iterDir, "baseline"),
    gatedDir: join(dirs.iterDir, "gated"),
    baseHistory: join(dirs.iterDir, "history-base.db"),
    gateHistory: join(dirs.iterDir, "history-gate.db"),
    gateUrl: options.gateUrl,
    threshold: options.threshold,
    gateModel: options.gateModel,
  });
};

export const main = async (options: Options): Promise<IterationRecord> => {
  const { service, productSha } = await preflightWithSha(options);
  const dirs = await setupIteration(options);
  const prepared = await prepareCorpus(options, dirs.iterDir, dirs.label);
  const scans = await runScans(dirs, options, prepared.corpus.repoDir);
  const scoring = await scorePrepared(
    options,
    prepared.corpus.repoDir,
    prepared.tracked,
    dirs.label,
  );
  const reports = await loadReports(scans);
  const record = buildRecord({
    label: dirs.label,
    productSha,
    options,
    prepared,
    service,
    baseSummary: reports.baseSummary,
    gatedSummary: reports.gatedSummary,
    baseFindings: reports.baseFindings,
    gatedFindings: reports.gatedFindings,
    scoring,
    lostIds: lostFindingIds(
      reports.baseFindings.piIds,
      reports.gatedFindings.piIds,
    ),
  });
  await finishIteration(dirs, options, record);
  return record;
};

const isMain = ((): boolean => {
  const entry = process.argv[1];
  return typeof entry === "string" && entry.endsWith("measure.ts");
})();

if (isMain) {
  main(parseArgs(process.argv.slice(2), ROOT)).catch((error: unknown) => {
    process.stderr.write(`measure failed: ${String(error)}\n`);
    process.exitCode = 1;
  });
}
