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
//   LIVE=1 LIVE_PI_PROVIDER_ID=… LIVE_PI_API_KEY_ENV=… LIVE_PI_MODEL_ID=… \
//   <key variable>=… pnpm --filter @codescan/e2e recall:live
//
// The corpus is synthetic; only its `repo/` tree is handed to the CLI.

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import { CORPUS_DOMAINS } from "./recall-bank.fixture.js";
import type { WrittenRecallCorpus } from "./recall-corpus.js";
import { RECALL_DEFAULT_SEED, writeRecallCorpus } from "./recall-corpus.js";
import { commitRecallCorpus } from "./recall-git.js";
import { parseLiveReport } from "./recall-live-report.js";
import type { RecallStream } from "./recall-match.js";
import { computeRecallReport } from "./recall-metrics.js";
import { missedLabelLines, reportMarkdown } from "./recall-report.js";

const execFileAsync = promisify(execFile);

const LIVE = process.env.LIVE === "1";
// Live pi provider: LIVE_PI_PROVIDER_ID, LIVE_PI_API_KEY_ENV (the name of the
// variable that holds the key) and LIVE_PI_MODEL_ID — no defaults.
const PI_PROVIDER_ID = process.env.LIVE_PI_PROVIDER_ID ?? "";
const PI_API_KEY_ENV = process.env.LIVE_PI_API_KEY_ENV ?? "";
const PI_MODEL_ID = process.env.LIVE_PI_MODEL_ID ?? "";
const PI_KEY = PI_API_KEY_ENV === "" ? undefined : process.env[PI_API_KEY_ENV];

const CLI_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../apps/cli/dist/apps/cli/src/cli.js",
);
const SCAN_TIMEOUT_MS = 3_600_000;
const SETUP_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/** Allowlist of the child environment: no ambient configuration leaks into
 * the measured run. */
const ENV_KEYS = ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "NO_PROXY"];

describe.skipIf(
  !(
    LIVE &&
    PI_PROVIDER_ID !== "" &&
    PI_MODEL_ID !== "" &&
    PI_KEY !== undefined &&
    PI_KEY !== ""
  ),
)("recall corpus — live Pi measurement", () => {
  let corpus: WrittenRecallCorpus;
  let domainsFile: string;
  let historyPath: string;
  let configFile: string;

  beforeAll(async () => {
    corpus = await writeRecallCorpus(RECALL_DEFAULT_SEED, tmpdir());
    await commitRecallCorpus(corpus.repoDir);
    domainsFile = join(corpus.root, "domains.txt");
    historyPath = join(corpus.root, "history.db");
    await writeFile(domainsFile, `${CORPUS_DOMAINS.join("\n")}\n`, "utf8");
    configFile = join(corpus.root, "pi.config.json");
    await writeFile(
      configFile,
      JSON.stringify({
        pi: {
          providerId: PI_PROVIDER_ID,
          apiKeyEnv: PI_API_KEY_ENV,
          modelId: PI_MODEL_ID,
        },
      }),
      "utf8",
    );
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await removeTempDir(corpus.root);
  });

  const measure = async (
    streams: "pi" | "oss,pi",
    metricStreams: readonly RecallStream[],
  ): Promise<void> => {
    const outDir = join(corpus.root, `out-${streams.replace(",", "-")}`);
    await mkdir(outDir, { recursive: true });
    const env: NodeJS.ProcessEnv = {
      CODESCAN_HISTORY_PATH: historyPath,
      [PI_API_KEY_ENV]: PI_KEY,
    };
    for (const key of ENV_KEYS) {
      const value = process.env[key];
      if (value !== undefined) env[key] = value;
    }
    await execFileAsync(
      process.execPath,
      [
        CLI_PATH,
        "scan",
        corpus.repoDir,
        "--streams",
        streams,
        "--no-fail",
        "--allow-check-errors",
        "--out",
        outDir,
        "--domains-file",
        domainsFile,
        "--config",
        configFile,
      ],
      {
        cwd: corpus.repoDir,
        env,
        timeout: SCAN_TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
      },
    );
    const report = parseLiveReport(
      await readFile(join(outDir, "findings.json"), "utf8"),
      await readFile(join(outDir, "summary.json"), "utf8"),
    );
    const recall = computeRecallReport({
      labels: corpus.labels,
      cleanPaths: corpus.files
        .filter((file) => file.clean)
        .map((file) => file.path),
      findings: report.findings,
      streams: metricStreams,
    });
    const missedDomains = metricStreams.map((stream) => {
      const lines = missedLabelLines(
        corpus.labels,
        recall.streams[stream]?.missed ?? [],
        "internal-domain",
      );
      return `### missed internal-domain (${stream}): ${lines.length}\n${lines.join("\n")}`;
    });
    process.stdout.write(
      `\n## live --streams ${streams}\n${report.facts}\n\n${reportMarkdown(recall)}\n${missedDomains.join("\n\n")}\n`,
    );
    expect(report.exitReason).toBe("completed");
    // A completed run in which Pi answered for no file measures nothing.
    expect(report.piChecked).toBeGreaterThan(0);
  };

  it("--streams pi", { timeout: SCAN_TIMEOUT_MS }, async () =>
    measure("pi", ["pi"]),
  );

  it("--streams oss,pi", { timeout: SCAN_TIMEOUT_MS }, async () =>
    measure("oss,pi", ["oss", "pi", "merged"]),
  );
});
