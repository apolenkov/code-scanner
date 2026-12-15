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
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import type { WrittenRecallCorpus } from "./recall-compare-parse/recall-corpus.js";
import { RECALL_DEFAULT_SEED, writeRecallCorpus } from "./recall-compare-parse/recall-corpus.js";
import { commitRecallCorpus } from "./recall-compare-parse/recall-git.js";
import type { StreamMetrics } from "./recall-metrics/recall-metrics.js";
import { computeRecallReport } from "./recall-metrics/recall-metrics.js";
import { scanOss } from "./recall-metrics/recall-oss-scan.js";
import { reportMarkdown } from "./recall-metrics/recall-report.js";

const execFileAsync = promisify(execFile);

const BASELINE_PATH = join(dirname(fileURLToPath(import.meta.url)), "oss-baseline.json");
const REQUIRE_GITLEAKS = process.env.CODESCAN_REQUIRE_GITLEAKS === "1";
const UPDATE_BASELINE = process.env.RECALL_UPDATE === "1";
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

interface OssGate {
  readonly root: string;
  readonly oss: StreamMetrics;
  readonly actual: OssBaseline;
  readonly baseline: OssBaseline;
}

const compareText = (left: string, right: string): number => {
  if (left === right) return 0;
  return left < right ? -1 : 1;
};

const baselineOf = (corpus: WrittenRecallCorpus, metrics: StreamMetrics): OssBaseline => {
  const missed = new Set(metrics.missed);
  return {
    schemaVersion: 1,
    seed: RECALL_DEFAULT_SEED,
    cases: Object.fromEntries(
      corpus.labels
        .filter((label) => label.truth === "pos")
        .map((label): [string, boolean] => [label.caseId, !missed.has(label.caseId)])
        .sort(([left], [right]) => compareText(left, right)),
    ),
    falsePositives: metrics.falsePositives,
  };
};

const diffLines = (before: OssBaseline, after: OssBaseline): string[] => [
  ...Object.entries(after.cases)
    .filter(([caseId, found]) => before.cases[caseId] !== found)
    .map(
      ([caseId, found]) => `case ${caseId}: ${String(before.cases[caseId])} -> ${String(found)}`,
    ),
  ...after.falsePositives
    .filter((item) => !before.falsePositives.includes(item))
    .map((item) => `+ false positive ${item}`),
  ...before.falsePositives
    .filter((item) => !after.falsePositives.includes(item))
    .map((item) => `- false positive ${item}`),
];

const scanGate = async (): Promise<Omit<OssGate, "baseline">> => {
  const corpus = await writeRecallCorpus(RECALL_DEFAULT_SEED, tmpdir());
  await commitRecallCorpus(corpus.repoDir);
  const outcome = await scanOss(corpus.repoDir);
  const report = computeRecallReport({
    labels: corpus.labels,
    cleanPaths: corpus.files.filter((file) => file.clean).map((file) => file.path),
    findings: outcome.findings,
    streams: ["oss"],
  });
  const oss = report.streams.oss;
  if (oss === undefined) throw new Error("oss metrics are missing");
  process.stdout.write(`${reportMarkdown(report)}\n`);
  return { root: corpus.root, oss, actual: baselineOf(corpus, oss) };
};

const setupGate = async (): Promise<OssGate> => {
  const scanned = await scanGate();
  if (UPDATE_BASELINE) {
    const before = JSON.parse(await readFile(BASELINE_PATH, "utf8")) as OssBaseline;
    process.stdout.write(`${diffLines(before, scanned.actual).join("\n")}\n`);
    await writeFile(
      BASELINE_PATH,
      `${JSON.stringify(scanned.actual, null, JSON_INDENT)}\n`,
      "utf8",
    );
  }
  const baseline = JSON.parse(await readFile(BASELINE_PATH, "utf8")) as OssBaseline;
  return { ...scanned, baseline };
};

const gate: OssGate | undefined = gitleaksBin ? await setupGate() : undefined;

const currentGate = (): OssGate => {
  if (gate === undefined) throw new Error("gitleaks is not installed");
  return gate;
};

it.runIf(REQUIRE_GITLEAKS)("gitleaks binary is installed when required", () => {
  expect(gitleaksBin).toBe(true);
});

const contractRecallTest = (): void => {
  it("finds every label whose contract names oss (contract recall 1.0)", () => {
    const { oss } = currentGate();
    expect(oss.contractMissed).toEqual([]);
    expect(oss.contract.total.recall).toBe(1);
  });
};

const lostPositivesTest = (): void => {
  it("loses no positive the baseline already finds", () => {
    const { actual, baseline } = currentGate();
    const lost = Object.entries(baseline.cases)
      .filter(([caseId, found]) => found && actual.cases[caseId] !== true)
      .map(([caseId]) => caseId);
    expect(lost).toEqual([]);
  });
};

const falsePositiveBaselineTest = (): void => {
  it("keeps false positives inside the baseline", () => {
    const { actual, baseline } = currentGate();
    const fresh = actual.falsePositives.filter((item) => !baseline.falsePositives.includes(item));
    expect(fresh).toEqual([]);
  });
};

const driftTest = (): void => {
  it("reports baseline drift so a human can refresh it", () => {
    const { actual, baseline } = currentGate();
    const drift = diffLines(baseline, actual);
    if (drift.length > 0) {
      process.stdout.write(
        `oss baseline drift (refresh with RECALL_UPDATE=1):\n${drift.join("\n")}\n`,
      );
    }
    expect(baseline.schemaVersion).toBe(1);
  });
};

describe.runIf(gitleaksBin)("recall corpus — oss offline gate", () => {
  afterAll(async () => {
    if (gate !== undefined) await removeTempDir(gate.root);
  });

  contractRecallTest();
  lostPositivesTest();
  falsePositiveBaselineTest();
  driftTest();
});
