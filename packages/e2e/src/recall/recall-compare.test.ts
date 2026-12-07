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

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { removeTempDir } from "../temp-dir.js";
import type { ComparisonRow } from "./recall-compare-render.js";
import {
  comparisonMarkdown,
  credentialRowPrefix,
} from "./recall-compare-render.js";
import type { ToolRun, ToolVersions } from "./recall-compare-run.js";
import {
  GITLEAKS_ARCHIVE_DEPTH,
  runGitleaks,
  runTrufflehog,
  toolVersions,
} from "./recall-compare-run.js";
import type { WrittenRecallCorpus } from "./recall-corpus.js";
import { RECALL_DEFAULT_SEED, writeRecallCorpus } from "./recall-corpus.js";
import { commitRecallCorpus } from "./recall-git.js";
import type { RecallStream } from "./recall-match.js";
import { computeRecallReport } from "./recall-metrics.js";
import { scanOss } from "./recall-oss-scan.js";

const COMPARE = process.env.COMPARE === "1";
const SETUP_TIMEOUT_MS = 600_000;
const MS_PER_SECOND = 1000;
const OSS_LABEL = "Code Scanner oss stream";
const EVIDENCE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../docs/evidence/scanner-comparison.md",
);

describe.skipIf(!COMPARE)(
  "recall corpus — comparison with bare scanners",
  () => {
    let corpus: WrittenRecallCorpus;
    let versions: ToolVersions;
    let first: readonly ComparisonRow[];
    let second: readonly ComparisonRow[];

    const rowOf = (run: ToolRun, stream: RecallStream): ComparisonRow => {
      const report = computeRecallReport({
        labels: corpus.labels,
        cleanPaths: corpus.files
          .filter((file) => file.clean)
          .map((file) => file.path),
        findings: run.findings,
        streams: [stream],
      });
      const metrics = report.streams[stream];
      if (metrics === undefined)
        throw new Error(`${stream} metrics are missing`);
      return { label: run.label, metrics, seconds: run.seconds };
    };

    const ossRun = async (): Promise<ToolRun> => {
      const started = performance.now();
      const outcome = await scanOss(corpus.repoDir);
      return {
        label: OSS_LABEL,
        findings: outcome.findings,
        seconds: Math.round(performance.now() - started) / MS_PER_SECOND,
      };
    };

    const measureAll = async (): Promise<readonly ComparisonRow[]> => {
      const workDir = await mkdtemp(join(corpus.root, "tools-"));
      const bare = await runGitleaks(
        corpus.repoDir,
        workDir,
        `gitleaks ${versions.gitleaks}, defaults`,
        0,
      );
      const unpacked = await runGitleaks(
        corpus.repoDir,
        workDir,
        `gitleaks ${versions.gitleaks}, archives unpacked (depth ${GITLEAKS_ARCHIVE_DEPTH})`,
        GITLEAKS_ARCHIVE_DEPTH,
      );
      const truffle = await runTrufflehog(
        corpus.repoDir,
        workDir,
        `trufflehog ${versions.trufflehog}, no verification`,
      );
      return [
        rowOf(bare, "merged"),
        rowOf(unpacked, "merged"),
        rowOf(truffle, "merged"),
        rowOf(await ossRun(), "oss"),
      ];
    };

    beforeAll(async () => {
      versions = await toolVersions();
      corpus = await writeRecallCorpus(RECALL_DEFAULT_SEED, tmpdir());
      await commitRecallCorpus(corpus.repoDir);
      first = await measureAll();
      second = await measureAll();
      const scanner = first.at(-1);
      if (scanner === undefined) throw new Error("oss row is missing");
      const positives = corpus.labels.filter((label) => label.truth === "pos");
      process.stdout.write(
        `${comparisonMarkdown({
          seed: RECALL_DEFAULT_SEED,
          versions: { ...versions },
          labels: {
            positive: positives.length,
            hardNeg: corpus.labels.length - positives.length,
            cleanFiles: corpus.files.filter((file) => file.clean).length,
          },
          rows: first,
          scanner,
          credentialCases: positives
            .filter((label) => label.kind === "credential-secret")
            .map((label) => label.caseId),
        })}\n`,
      );
    }, SETUP_TIMEOUT_MS);

    afterAll(async () => {
      await removeTempDir(corpus.root);
    });

    it("lets every run see the corpus", () => {
      expect(first).toHaveLength(4);
      for (const row of first) {
        expect(row.metrics.total.tp + row.metrics.total.fp).toBeGreaterThan(0);
      }
    });

    it("matches the numbers on the evidence page", async () => {
      const page = await readFile(EVIDENCE_PATH, "utf8");
      for (const row of first) {
        expect(page).toContain(credentialRowPrefix(row));
      }
    });

    it("gives the same counts on a second run", () => {
      const counts = (rows: readonly ComparisonRow[]) =>
        rows.map(({ label, metrics }) => ({ label, ...metrics }));
      expect(counts(second)).toEqual(counts(first));
    });
  },
);
