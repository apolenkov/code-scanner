// Reproducible comparison of the `oss` stream with bare gitleaks, which it is
// built on, and bare trufflehog (OpenSpec change scanner-comparison,
// capability recall-corpus).
// Opt-in: skipped unless COMPARE=1, because it needs both binaries and is
// not part of CI.
//
//   pnpm --filter @codescan/e2e recall:compare
//
// The corpus is built from the default seed, committed into a throwaway git
// repository and read four times: bare `gitleaks dir`, `gitleaks dir` with
// archives unpacked, bare `trufflehog filesystem` and the real `oss` stream.
// Every finding goes through the same matcher against the same labels. The
// numbers go to docs/evidence/scanner-comparison.md by hand. The only hard
// checks are that every run saw the corpus and that a second run gives the
// same counts.

import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import type {
  ComparisonInput,
  ComparisonRow,
} from "./recall-compare-parse/recall-compare-render.js";
import {
  comparisonMarkdown,
  credentialRowPrefix,
} from "./recall-compare-parse/recall-compare-render.js";
import type { ToolRun, ToolVersions } from "./recall-compare-parse/recall-compare-run.js";
import {
  GITLEAKS_ARCHIVE_DEPTH,
  runGitleaks,
  runTrufflehog,
  toolVersions,
} from "./recall-compare-parse/recall-compare-run.js";
import type { WrittenRecallCorpus } from "./recall-compare-parse/recall-corpus.js";
import { RECALL_DEFAULT_SEED, writeRecallCorpus } from "./recall-compare-parse/recall-corpus.js";
import { commitRecallCorpus } from "./recall-compare-parse/recall-git.js";
import type { RecallStream } from "./recall-compare-parse/recall-match.js";
import { computeRecallReport } from "./recall-metrics/recall-metrics.js";
import { scanOss } from "./recall-metrics/recall-oss-scan.js";

const COMPARE = process.env.COMPARE === "1";
const MS_PER_SECOND = 1000;
const OSS_LABEL = "Code Scanner oss stream";
const EVIDENCE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../docs/evidence/scanner-comparison.md",
);

interface ComparisonFixture {
  readonly root: string;
  readonly first: readonly ComparisonRow[];
  readonly second: readonly ComparisonRow[];
}

const rowOf = (corpus: WrittenRecallCorpus, run: ToolRun, stream: RecallStream): ComparisonRow => {
  const report = computeRecallReport({
    labels: corpus.labels,
    cleanPaths: corpus.files.filter((file) => file.clean).map((file) => file.path),
    findings: run.findings,
    streams: [stream],
  });
  const metrics = report.streams[stream];
  if (metrics === undefined) throw new Error(`${stream} metrics are missing`);
  return { label: run.label, metrics, seconds: run.seconds };
};

const ossRun = async (corpus: WrittenRecallCorpus): Promise<ToolRun> => {
  const started = performance.now();
  const outcome = await scanOss(corpus.repoDir);
  return {
    label: OSS_LABEL,
    findings: outcome.findings,
    seconds: Math.round(performance.now() - started) / MS_PER_SECOND,
  };
};

const measureAll = async (
  corpus: WrittenRecallCorpus,
  versions: ToolVersions,
): Promise<readonly ComparisonRow[]> => {
  const workDir = await mkdtemp(join(corpus.root, "tools-"));
  const bare = await runGitleaks({
    repoDir: corpus.repoDir,
    workDir,
    label: `gitleaks ${versions.gitleaks}, defaults`,
    archiveDepth: 0,
  });
  const unpacked = await runGitleaks({
    repoDir: corpus.repoDir,
    workDir,
    label: `gitleaks ${versions.gitleaks}, archives unpacked (depth ${String(GITLEAKS_ARCHIVE_DEPTH)})`,
    archiveDepth: GITLEAKS_ARCHIVE_DEPTH,
  });
  const truffle = await runTrufflehog(
    corpus.repoDir,
    workDir,
    `trufflehog ${versions.trufflehog}, no verification`,
  );
  const oss = await ossRun(corpus);
  return [
    rowOf(corpus, bare, "merged"),
    rowOf(corpus, unpacked, "merged"),
    rowOf(corpus, truffle, "merged"),
    rowOf(corpus, oss, "oss"),
  ];
};

const comparisonInput = (
  corpus: WrittenRecallCorpus,
  versions: ToolVersions,
  rows: readonly ComparisonRow[],
): ComparisonInput => {
  const scanner = rows.at(-1);
  if (scanner === undefined) throw new Error("oss row is missing");
  const positives = corpus.labels.filter((label) => label.truth === "pos");
  return {
    seed: RECALL_DEFAULT_SEED,
    versions: { ...versions },
    labels: {
      positive: positives.length,
      hardNeg: corpus.labels.length - positives.length,
      cleanFiles: corpus.files.filter((file) => file.clean).length,
    },
    rows,
    scanner,
    credentialCases: positives
      .filter((label) => label.kind === "credential-secret")
      .map((label) => label.caseId),
  };
};

const setupComparison = async (): Promise<ComparisonFixture> => {
  const versions = await toolVersions();
  const corpus = await writeRecallCorpus(RECALL_DEFAULT_SEED, tmpdir());
  await commitRecallCorpus(corpus.repoDir);
  const first = await measureAll(corpus, versions);
  const second = await measureAll(corpus, versions);
  process.stdout.write(`${comparisonMarkdown(comparisonInput(corpus, versions, first))}\n`);
  return { root: corpus.root, first, second };
};

const fixture: ComparisonFixture | undefined = COMPARE ? await setupComparison() : undefined;

const currentFixture = (): ComparisonFixture => {
  if (fixture === undefined) throw new Error("COMPARE fixture is missing");
  return fixture;
};

const corpusSeenTest = (): void => {
  it("lets every run see the corpus", () => {
    const rows = currentFixture().first;
    expect(rows).toHaveLength(4);
    rows.forEach((row) => {
      expect(row.metrics.total.tp + row.metrics.total.fp).toBeGreaterThan(0);
    });
  });
};

const evidencePageTest = (): void => {
  it("matches the numbers on the evidence page", async () => {
    const page = await readFile(EVIDENCE_PATH, "utf8");
    currentFixture().first.forEach((row) => {
      expect(page).toContain(credentialRowPrefix(row));
    });
  });
};

const rowCounts = (rows: readonly ComparisonRow[]) =>
  rows.map(({ label, metrics }) => ({ label, ...metrics }));

const secondRunTest = (): void => {
  it("gives the same counts on a second run", () => {
    const { first, second } = currentFixture();
    expect(rowCounts(second)).toEqual(rowCounts(first));
  });
};

describe.skipIf(!COMPARE)("recall corpus — comparison with bare scanners", () => {
  afterAll(async () => {
    if (fixture !== undefined) await removeTempDir(fixture.root);
  });

  corpusSeenTest();
  evidencePageTest();
  secondRunTest();
});
