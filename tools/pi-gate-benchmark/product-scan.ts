/// <reference types="node" />

// Product side of the Pi-gate benchmark: paired CLI scans (baseline and
// gated) plus report parsing.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { benchPiProvider } from "./pi-batch-call.js";
import { joinGatePath, run } from "./scan-spawn.js";

export { gitOut } from "./scan-spawn.js";

const EXPECTED_GATE_RUN = "jaredpalmer/kev-4b";
const MODELS_TIMEOUT_MS = 10_000;

export interface GateService {
  readonly name: string;
  readonly run: string;
  readonly base: string;
  readonly releaseDate: string;
  readonly backend: string;
  readonly dtype: string;
  readonly temperature: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asNumber = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

/** Pin check: the measured gate must serve the expected weight revision. */
export const readGateService = async (
  gateUrl: string,
  model: string,
): Promise<GateService> => {
  const response = await fetch(joinGatePath(gateUrl, "/v1/models"), {
    signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`gate /v1/models -> HTTP ${response.status}`);
  }
  const text = await response.text();
  const body: unknown = JSON.parse(text) as unknown;
  const raw: unknown = isRecord(body) ? body.models : undefined;
  if (!Array.isArray(raw)) {
    throw new TypeError("gate /v1/models: bad shape");
  }
  const entry: unknown = raw.find(
    (modelEntry) => isRecord(modelEntry) && modelEntry.name === model,
  );
  if (!isRecord(entry)) {
    throw new Error(`gate model ${model} not in /v1/models`);
  }
  const run = asString(entry.run);
  if (run !== EXPECTED_GATE_RUN) {
    throw new Error(`gate run changed: ${run} (expected ${EXPECTED_GATE_RUN})`);
  }
  const temperature = entry.temperature;
  return {
    name: model,
    run,
    base: asString(entry.base),
    releaseDate: asString(entry.release_date),
    backend: asString(entry.backend),
    dtype: asString(entry.dtype),
    temperature: typeof temperature === "number" ? temperature : 0,
  };
};

const SCAN_ENV_KEYS = [
  "PATH",
  "HOME",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "NO_PROXY",
] as const;

const scanEnv = (historyPath: string): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const key of SCAN_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  // The key sits in the variable BENCH_PI_API_KEY_ENV names.
  const keyVar = benchPiProvider().apiKeyEnv;
  const key = process.env[keyVar];
  if (key !== undefined) env[keyVar] = key;
  env.CODESCAN_HISTORY_PATH = historyPath;
  return env;
};

interface PairedScans {
  readonly baseDir: string;
  readonly gatedDir: string;
}

interface ScanRequest {
  readonly cliPath: string;
  readonly repoDir: string;
  readonly baseDir: string;
  readonly gatedDir: string;
  readonly baseHistory: string;
  readonly gateHistory: string;
  readonly gateUrl: string;
  readonly threshold: number;
  readonly gateModel: string;
}

const commonArgs = (
  input: ScanRequest,
  configPath: string,
): readonly string[] => [
  input.cliPath,
  "scan",
  input.repoDir,
  "--streams",
  "pi",
  "--config",
  configPath,
  "--no-fail",
];

const gatedArgs = (
  input: ScanRequest,
  configPath: string,
): readonly string[] => [
  ...commonArgs(input, configPath),
  "--out",
  input.gatedDir,
  "--pi-gate-url",
  input.gateUrl,
  "--pi-gate-threshold",
  String(input.threshold),
  "--pi-gate-model",
  input.gateModel,
];

/** Two product scans of one corpus: reference without the gate, then with. */
export const runPairedScans = async (
  input: ScanRequest,
): Promise<PairedScans> => {
  // The `pi` section of the trusted config comes from BENCH_PI_*.
  const configDir = await mkdtemp(join(tmpdir(), "pi-bench-config-"));
  try {
    const configPath = join(configDir, "pi.config.json");
    await writeFile(configPath, JSON.stringify({ pi: benchPiProvider() }));
    await run(
      [...commonArgs(input, configPath), "--out", input.baseDir],
      input.repoDir,
      scanEnv(input.baseHistory),
    );
    await run(
      gatedArgs(input, configPath),
      input.repoDir,
      scanEnv(input.gateHistory),
    );
    return { baseDir: input.baseDir, gatedDir: input.gatedDir };
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
};

export interface ReportSummary {
  readonly piCalls: number;
  readonly piAttempts: number;
  readonly piIn: number;
  readonly piOut: number;
  readonly eligible: number;
  readonly selected: number;
  readonly checked: number;
  readonly notSelected: number;
  readonly modelId: string;
  readonly modelRevision: string;
  readonly detectorVersion: string;
}

export const readSummary = async (
  reportDir: string,
): Promise<ReportSummary> => {
  const parsed: unknown = JSON.parse(
    await readFile(join(reportDir, "summary.json"), "utf8"),
  ) as unknown;
  if (!isRecord(parsed)) throw new Error("summary.json: bad shape");
  const usage = isRecord(parsed.usage) ? parsed.usage : {};
  const tokens = isRecord(usage.piTokens) ? usage.piTokens : {};
  const coverage = isRecord(parsed.piCoverage) ? parsed.piCoverage : {};
  const provenance = isRecord(parsed.piProvenance) ? parsed.piProvenance : {};
  return {
    piCalls: asNumber(usage.piCalls),
    piAttempts: asNumber(usage.piAttempts),
    piIn: asNumber(tokens.input),
    piOut: asNumber(tokens.output),
    eligible: asNumber(coverage.eligible),
    selected: asNumber(coverage.selected),
    checked: asNumber(coverage.checked),
    notSelected: asNumber(coverage.notSelected),
    modelId: asString(provenance.modelId, "unknown"),
    modelRevision: asString(provenance.modelRevision, "unknown"),
    detectorVersion: asString(provenance.detectorVersion, "unknown"),
  };
};

export interface ReportFindings {
  /** Pi finding ids. */
  readonly piIds: readonly string[];
  /** Pi finding ids per repo-relative path. */
  readonly byPath: ReadonlyMap<string, readonly string[]>;
  /** Repo-relative paths per Pi finding id. */
  readonly pathsById: ReadonlyMap<string, readonly string[]>;
  /** Paths with piStatus not-selected (gated run). */
  readonly notSelectedPaths: readonly string[];
}

const collectFinding = (
  finding: unknown,
  piIds: string[],
  byPath: Map<string, string[]>,
  pathsById: Map<string, string[]>,
): void => {
  if (!isRecord(finding)) return;
  const detectors = Array.isArray(finding.detectors) ? finding.detectors : [];
  if (!detectors.includes("pi")) return;
  const id = asString(finding.id);
  piIds.push(id);
  const kept: string[] = [];
  const paths = Array.isArray(finding.paths) ? finding.paths : [];
  for (const path of paths) {
    if (typeof path !== "string") continue;
    kept.push(path);
    const list = byPath.get(path) ?? [];
    list.push(id);
    byPath.set(path, list);
  }
  pathsById.set(id, kept);
};

export const readFindings = async (
  reportDir: string,
): Promise<ReportFindings> => {
  const parsed: unknown = JSON.parse(
    await readFile(join(reportDir, "findings.json"), "utf8"),
  ) as unknown;
  if (!isRecord(parsed)) throw new Error("findings.json: bad shape");
  const rawFindings: unknown = parsed.findings;
  const rawFiles: unknown = parsed.files;
  const findings: readonly unknown[] = Array.isArray(rawFindings)
    ? rawFindings
    : [];
  const files: readonly unknown[] = Array.isArray(rawFiles) ? rawFiles : [];
  const piIds: string[] = [];
  const byPath = new Map<string, string[]>();
  const pathsById = new Map<string, string[]>();
  for (const finding of findings) {
    collectFinding(finding, piIds, byPath, pathsById);
  }
  const notSelectedPaths: string[] = [];
  for (const file of files) {
    if (!isRecord(file)) continue;
    if (file.piStatus === "not-selected" && typeof file.path === "string") {
      notSelectedPaths.push(file.path);
    }
  }
  return { piIds, byPath, pathsById, notSelectedPaths };
};
