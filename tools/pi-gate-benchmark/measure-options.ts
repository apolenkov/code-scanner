/// <reference types="node" />

// CLI options of the Pi-gate benchmark harness.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_GATE_URL = "http://127.0.0.1:8010";
const DEFAULT_GATE_MODEL = "kev-latest";
/** Weight snapshot serving jaredpalmer/kev-4b on :8010 — verified against
 * the service log (snapshots/6cfce5c2…); override with --gate-snapshot
 * when the service changes. */
const DEFAULT_GATE_SNAPSHOT = "6cfce5c2fa4b4bd64026336ab649c5ca78857d52";
const DEFAULT_THRESHOLD = 0.2;
const DEFAULT_SEED = 2301;
const DEFAULT_COUNT = 180;
const DEFAULT_GATE_CONCURRENCY = 4;

export interface Options {
  readonly workDir: string | undefined;
  readonly threshold: number;
  readonly seed: number;
  readonly count: number;
  readonly withOss: boolean;
  readonly label: string | undefined;
  readonly gateUrl: string;
  readonly gateModel: string;
  readonly gateSnapshot: string;
  readonly evidence: string;
  readonly gateConcurrency: number;
}

interface StringOptions {
  workDir?: string | undefined;
  label?: string | undefined;
  gateUrl: string;
  gateModel: string;
  gateSnapshot: string;
  evidence: string;
}

interface NumberOptions {
  threshold: number;
  seed: number;
  count: number;
  gateConcurrency: number;
}

const takeString = (
  argv: readonly string[],
  index: number,
  current: string,
): string => argv[index + 1] ?? current;

const parseStrings = (argv: readonly string[]): StringOptions => {
  const out: StringOptions = {
    gateUrl: DEFAULT_GATE_URL,
    gateModel: DEFAULT_GATE_MODEL,
    gateSnapshot: DEFAULT_GATE_SNAPSHOT,
    evidence: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--work-dir") out.workDir = argv[i + 1];
    else if (arg === "--label") out.label = argv[i + 1];
    else if (arg === "--gate-url")
      out.gateUrl = takeString(argv, i, out.gateUrl);
    else if (arg === "--gate-model")
      out.gateModel = takeString(argv, i, out.gateModel);
    else if (arg === "--gate-snapshot") {
      out.gateSnapshot = takeString(argv, i, out.gateSnapshot);
    } else if (arg === "--evidence")
      out.evidence = takeString(argv, i, out.evidence);
  }
  return out;
};

const takeNumber = (
  argv: readonly string[],
  index: number,
  current: number,
): number => {
  const next = argv[index + 1];
  return next === undefined ? current : Number(next);
};

const parseNumbers = (argv: readonly string[]): NumberOptions => {
  const out: NumberOptions = {
    threshold: DEFAULT_THRESHOLD,
    seed: DEFAULT_SEED,
    count: DEFAULT_COUNT,
    gateConcurrency: DEFAULT_GATE_CONCURRENCY,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--threshold")
      out.threshold = takeNumber(argv, i, out.threshold);
    else if (arg === "--seed") out.seed = takeNumber(argv, i, out.seed);
    else if (arg === "--count") out.count = takeNumber(argv, i, out.count);
    else if (arg === "--gate-concurrency") {
      out.gateConcurrency = takeNumber(argv, i, out.gateConcurrency);
    }
  }
  return out;
};

const validNumbers = (numbers: NumberOptions): boolean =>
  Number.isFinite(numbers.threshold) &&
  numbers.threshold >= 0 &&
  numbers.threshold <= 1 &&
  Number.isSafeInteger(numbers.seed) &&
  Number.isSafeInteger(numbers.count) &&
  numbers.count >= 1 &&
  Number.isSafeInteger(numbers.gateConcurrency) &&
  numbers.gateConcurrency >= 1;

const defaultEvidencePath = (repoRoot: string): string =>
  join(repoRoot, "docs", "evidence", "pi-gate-stage-1.md");

export const defaultWorkDir = (): Promise<string> =>
  mkdtemp(join(tmpdir(), "pi-gate-benchmark-"));

export const parseArgs = (
  argv: readonly string[],
  repoRoot: string,
): Options => {
  const strings = parseStrings(argv);
  const numbers = parseNumbers(argv);
  if (!validNumbers(numbers))
    throw new Error("measure: invalid numeric option");
  return {
    workDir: strings.workDir,
    threshold: numbers.threshold,
    seed: numbers.seed,
    count: numbers.count,
    withOss: !argv.includes("--no-oss"),
    label: strings.label,
    gateUrl: strings.gateUrl,
    gateModel: strings.gateModel,
    gateSnapshot: strings.gateSnapshot,
    evidence:
      strings.evidence === ""
        ? defaultEvidencePath(repoRoot)
        : strings.evidence,
    gateConcurrency: numbers.gateConcurrency,
  };
};
