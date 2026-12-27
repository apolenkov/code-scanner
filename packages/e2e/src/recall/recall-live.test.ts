// Live Pi recall measurement (OpenSpec capability recall-corpus). Opt-in:
// skipped unless LIVE=1 and the LIVE_PI_* provider variables are set, never part of the
// default lane. It drives the BUILT CLI exactly as a user would
// (`scan <repo> --streams pi`, then `--streams oss,pi`, both `--no-fail` and
// `--allow-check-errors`),
// matches the report against the corpus labels and PRINTS the metrics per
// stream x kind plus the contract recall. There are no recall thresholds —
// Pi is stochastic, the numbers go to docs/evidence/recall-pi.md by hand.
// The only hard check is that the scan finished and Pi really answered.
//
//   LIVE=1 LIVE_PI_BASE_URL=… LIVE_PI_PROVIDER_ID=… LIVE_PI_API_KEY_ENV=… LIVE_PI_MODEL_ID=… \
//   <key variable>=… pnpm --filter @codescan/e2e recall:live
//
// The corpus is synthetic; only its `repo/` tree is handed to the CLI.

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import { CORPUS_DOMAINS } from "./recall-bank/recall-bank.fixture.js";
import type { WrittenRecallCorpus } from "./recall-corpus/recall-corpus.js";
import { RECALL_DEFAULT_SEED, writeRecallCorpus } from "./recall-corpus/recall-corpus.js";
import { commitRecallCorpus } from "./recall-corpus/recall-git.js";
import type { RecallLabel } from "./recall-corpus/recall-types.js";
import { parseLiveReport } from "./recall-metrics/recall-live-report.js";
import type { RecallStream } from "./recall-metrics/recall-match.js";
import { computeRecallReport } from "./recall-metrics/recall-metrics.js";
import { missedLabelLines, reportMarkdown } from "./recall-metrics/recall-report.js";

const execFileAsync = promisify(execFile);

const LIVE = process.env.LIVE === "1";
// Live pi provider: LIVE_PI_BASE_URL, LIVE_PI_PROVIDER_ID, LIVE_PI_API_KEY_ENV (the name of the
// variable that holds the key) and LIVE_PI_MODEL_ID — no defaults.
const PI_BASE_URL = process.env.LIVE_PI_BASE_URL ?? "";
const PI_PROVIDER_ID = process.env.LIVE_PI_PROVIDER_ID ?? "";
const PI_API_KEY_ENV = process.env.LIVE_PI_API_KEY_ENV ?? "";
const PI_MODEL_ID = process.env.LIVE_PI_MODEL_ID ?? "";
const PI_KEY = PI_API_KEY_ENV === "" ? undefined : process.env[PI_API_KEY_ENV];

const CLI_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../apps/cli/dist/apps/cli/src/cli.js",
);
const SCAN_TIMEOUT_MS = 3_600_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** Allowlist of the child environment: no ambient configuration leaks into
 * the measured run. */
const ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NO_PROXY"];

interface LiveContext {
  readonly corpus: WrittenRecallCorpus;
  readonly domainsFile: string;
  readonly historyPath: string;
  readonly configFile: string;
}

const liveReady =
  LIVE && PI_PROVIDER_ID !== "" && PI_MODEL_ID !== "" && PI_KEY !== undefined && PI_KEY !== "";

const setupLive = async (): Promise<LiveContext> => {
  const corpus = await writeRecallCorpus(RECALL_DEFAULT_SEED, tmpdir());
  await commitRecallCorpus(corpus.repoDir);
  const domainsFile = join(corpus.root, "domains.txt");
  const historyPath = join(corpus.root, "history.db");
  const configFile = join(corpus.root, "pi.config.json");
  await writeFile(domainsFile, `${CORPUS_DOMAINS.join("\n")}\n`, "utf8");
  const piConfig = {
    pi: {
      baseUrl: PI_BASE_URL,
      providerId: PI_PROVIDER_ID,
      apiKeyEnv: PI_API_KEY_ENV,
      modelId: PI_MODEL_ID,
    },
  };
  await writeFile(configFile, JSON.stringify(piConfig), "utf8");
  return { corpus, domainsFile, historyPath, configFile };
};

const childEnv = (historyPath: string): NodeJS.ProcessEnv => {
  const ambient = Object.fromEntries(
    ENV_KEYS.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value] as const];
    }),
  );
  return { ...ambient, CODESCAN_HISTORY_PATH: historyPath, [PI_API_KEY_ENV]: PI_KEY };
};

const scanArgs = (
  context: LiveContext,
  streams: "pi" | "oss,pi",
  outDir: string,
): readonly string[] => [
  CLI_PATH,
  "scan",
  context.corpus.repoDir,
  "--streams",
  streams,
  "--no-fail",
  "--allow-check-errors",
  "--out",
  outDir,
  "--domains-file",
  context.domainsFile,
  "--config",
  context.configFile,
];

const runLauncher = async (
  context: LiveContext,
  streams: "pi" | "oss,pi",
  outDir: string,
): Promise<void> => {
  await execFileAsync(process.execPath, [...scanArgs(context, streams, outDir)], {
    cwd: context.corpus.repoDir,
    env: childEnv(context.historyPath),
    timeout: SCAN_TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
  });
};

const missedDomainSections = (
  labels: readonly RecallLabel[],
  recall: ReturnType<typeof computeRecallReport>,
  metricStreams: readonly RecallStream[],
): readonly string[] =>
  metricStreams.map((stream) => {
    const lines = missedLabelLines(labels, recall.streams[stream]?.missed ?? [], "internal-domain");
    return `### missed internal-domain (${stream}): ${String(lines.length)}\n${lines.join("\n")}`;
  });

const measure = async (
  context: LiveContext,
  streams: "pi" | "oss,pi",
  metricStreams: readonly RecallStream[],
): Promise<void> => {
  const outDir = join(context.corpus.root, `out-${streams.replace(",", "-")}`);
  await mkdir(outDir, { recursive: true });
  await runLauncher(context, streams, outDir);
  const report = parseLiveReport(
    await readFile(join(outDir, "findings.json"), "utf8"),
    await readFile(join(outDir, "summary.json"), "utf8"),
  );
  const recall = computeRecallReport({
    labels: context.corpus.labels,
    cleanPaths: context.corpus.files.filter((file) => file.clean).map((file) => file.path),
    findings: report.findings,
    streams: metricStreams,
  });
  const missedDomains = missedDomainSections(context.corpus.labels, recall, metricStreams);
  process.stdout.write(
    `\n## live --streams ${streams}\n${report.facts}\n\n${reportMarkdown(recall)}\n${missedDomains.join("\n\n")}\n`,
  );
  expect(report.exitReason).toBe("completed");
  // A completed run in which Pi answered for no file measures nothing.
  expect(report.piChecked).toBeGreaterThan(0);
};

const contextForRun: LiveContext | undefined = liveReady ? await setupLive() : undefined;

const liveContext = (): LiveContext => {
  if (contextForRun === undefined) throw new Error("LIVE context is missing");
  return contextForRun;
};

describe.skipIf(!liveReady)("recall corpus — live Pi measurement", () => {
  afterAll(async () => {
    if (contextForRun !== undefined) await removeTempDir(contextForRun.corpus.root);
  });

  it("--streams pi", { timeout: SCAN_TIMEOUT_MS }, async () => {
    await measure(liveContext(), "pi", ["pi"]);
  });

  it("--streams oss,pi", { timeout: SCAN_TIMEOUT_MS }, async () => {
    await measure(liveContext(), "oss,pi", ["oss", "pi", "merged"]);
  });
});
