// Offline `oss` gate of the recall corpus (OpenSpec capability recall-corpus).
// Materializes the labelled synthetic corpus, commits it into a throwaway git
// repository and runs the REAL `oss` stream (gitleaks `dir` + `git` scans plus
// the FIO worker pool) in-process — no network, no Pi. The findings are matched
// against the labels and compared with the committed `oss-baseline.json`:
//   - every label with `expectedBy` containing "oss" must be found
//     (contract recall 1.0);
//   - no positive found in the baseline may be lost;
//   - false positives must stay a subset of the baseline.
// Update the baseline only after reading the printed diff:
// `RECALL_UPDATE=1 pnpm --filter @codescan/e2e exec vitest run src/recall/recall-oss.test.ts`.
// CI sets CODESCAN_REQUIRE_GITLEAKS=1, so a missing binary fails instead of
// skipping (same scheme as the detectors package).

import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { ScanConfig } from "@codescan/core";
import {
  createNullCacheStore,
  DEFAULT_AGW_CONCURRENCY,
  DEFAULT_FILES_CONCURRENCY,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_OSS_CONCURRENCY,
  DEFAULT_PI_CONCURRENCY,
  listTrackedFiles,
  readFileItem,
  runScan,
} from "@codescan/core";
import { createOssDetector } from "@codescan/detectors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import { CORPUS_DOMAINS } from "./recall-bank.fixture.js";
import type { WrittenRecallCorpus } from "./recall-corpus.js";
import { RECALL_DEFAULT_SEED, writeRecallCorpus } from "./recall-corpus.js";
import { commitRecallCorpus } from "./recall-git.js";
import type { StreamMetrics } from "./recall-metrics.js";
import { computeRecallReport } from "./recall-metrics.js";
import { reportMarkdown } from "./recall-report.js";

const execFileAsync = promisify(execFile);

const BASELINE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "oss-baseline.json",
);
const REQUIRE_GITLEAKS = process.env.CODESCAN_REQUIRE_GITLEAKS === "1";
const UPDATE_BASELINE = process.env.RECALL_UPDATE === "1";
const SCAN_TIMEOUT_MS = 120_000;
const JSON_INDENT = 2;

const gitleaksBin = await execFileAsync("gitleaks", ["version"]).then(
  () => true,
  () => false,
);

/** The committed expectation: which positives `oss` finds and which
 * `path:line:kind` false positives it is known to produce (no excerpts). */
interface OssBaseline {
  readonly schemaVersion: 1;
  readonly seed: string;
  readonly cases: Readonly<Record<string, boolean>>;
  readonly falsePositives: readonly string[];
}

const compareText = (left: string, right: string): number =>
  left === right ? 0 : left < right ? -1 : 1;

const scanOss = async (repoDir: string) => {
  const trackedPaths = new Set(
    (await listTrackedFiles(repoDir)).map((entry) => entry.path),
  );
  const detector = createOssDetector({
    repoRoot: repoDir,
    trackedPaths,
    domains: CORPUS_DOMAINS,
  });
  const config: ScanConfig = {
    targetDir: repoDir,
    streams: ["oss"],
    maxFileBytes: DEFAULT_MAX_FILE_BYTES,
    concurrency: {
      files: DEFAULT_FILES_CONCURRENCY,
      agw: DEFAULT_AGW_CONCURRENCY,
      pi: DEFAULT_PI_CONCURRENCY,
      oss: DEFAULT_OSS_CONCURRENCY,
    },
    reveal: false,
    cacheEnabled: false,
    configHash: "recall-oss-v1",
  };
  try {
    return await runScan(config, {
      detectors: [detector],
      discovery: { list: (dir) => listTrackedFiles(dir) },
      fileSource: { read: (entry, opts) => readFileItem(entry, opts) },
      cache: createNullCacheStore(),
      now: () => Date.now(),
      monotonicNow: () => performance.now(),
    });
  } finally {
    await detector.close();
  }
};

const baselineOf = (
  corpus: WrittenRecallCorpus,
  metrics: StreamMetrics,
): OssBaseline => {
  const missed = new Set(metrics.missed);
  return {
    schemaVersion: 1,
    seed: RECALL_DEFAULT_SEED,
    cases: Object.fromEntries(
      corpus.labels
        .filter((label) => label.truth === "pos")
        .map((label): [string, boolean] => [
          label.caseId,
          !missed.has(label.caseId),
        ])
        .sort(([left], [right]) => compareText(left, right)),
    ),
    falsePositives: metrics.falsePositives,
  };
};

const diffLines = (before: OssBaseline, after: OssBaseline): string[] => [
  ...Object.entries(after.cases)
    .filter(([caseId, found]) => before.cases[caseId] !== found)
    .map(
      ([caseId, found]) =>
        `case ${caseId}: ${String(before.cases[caseId])} -> ${String(found)}`,
    ),
  ...after.falsePositives
    .filter((item) => !before.falsePositives.includes(item))
    .map((item) => `+ false positive ${item}`),
  ...before.falsePositives
    .filter((item) => !after.falsePositives.includes(item))
    .map((item) => `- false positive ${item}`),
];

it.runIf(REQUIRE_GITLEAKS)("gitleaks binary is installed when required", () => {
  expect(gitleaksBin).toBe(true);
});

describe.runIf(gitleaksBin)("recall corpus — oss offline gate", () => {
  let corpus: WrittenRecallCorpus;
  let oss: StreamMetrics;
  let actual: OssBaseline;
  let baseline: OssBaseline;

  beforeAll(async () => {
    corpus = await writeRecallCorpus(RECALL_DEFAULT_SEED, tmpdir());
    await commitRecallCorpus(corpus.repoDir);
    const outcome = await scanOss(corpus.repoDir);
    const report = computeRecallReport({
      labels: corpus.labels,
      cleanPaths: corpus.files
        .filter((file) => file.clean)
        .map((file) => file.path),
      findings: outcome.findings,
      streams: ["oss"],
    });
    const metrics = report.streams.oss;
    if (metrics === undefined) throw new Error("oss metrics are missing");
    oss = metrics;
    process.stdout.write(`${reportMarkdown(report)}\n`);
    actual = baselineOf(corpus, oss);
    if (UPDATE_BASELINE) {
      baseline = JSON.parse(
        await readFile(BASELINE_PATH, "utf8"),
      ) as OssBaseline;
      process.stdout.write(`${diffLines(baseline, actual).join("\n")}\n`);
      await writeFile(
        BASELINE_PATH,
        `${JSON.stringify(actual, null, JSON_INDENT)}\n`,
        "utf8",
      );
    }
    baseline = JSON.parse(await readFile(BASELINE_PATH, "utf8")) as OssBaseline;
  }, SCAN_TIMEOUT_MS);

  afterAll(async () => {
    await removeTempDir(corpus.root);
  });

  it("finds every label whose contract names oss (contract recall 1.0)", () => {
    expect(oss.contractMissed).toEqual([]);
    expect(oss.contract.total.recall).toBe(1);
  });

  it("loses no positive the baseline already finds", () => {
    const lost = Object.entries(baseline.cases)
      .filter(([caseId, found]) => found && actual.cases[caseId] !== true)
      .map(([caseId]) => caseId);
    expect(lost).toEqual([]);
  });

  it("keeps false positives inside the baseline", () => {
    const fresh = actual.falsePositives.filter(
      (item) => !baseline.falsePositives.includes(item),
    );
    expect(fresh).toEqual([]);
  });

  it("reports baseline drift so a human can refresh it", () => {
    const drift = diffLines(baseline, actual);
    if (drift.length > 0) {
      process.stdout.write(
        `oss baseline drift (refresh with RECALL_UPDATE=1):\n${drift.join("\n")}\n`,
      );
    }
    expect(baseline.schemaVersion).toBe(1);
  });
});
