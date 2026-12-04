/// <reference types="node" />

// Corpus preparation for one benchmark iteration: deterministic
// generation, optional verified OSS layer, tracked-file listing.

import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { CorpusBucket } from "./bank.js";
import type { OssFetchResult } from "./fetch-oss.js";
import { fetchOssPins, OSS_PINS, writeOssLayer } from "./fetch-oss.js";
import {
  generateCorpus,
  type GeneratedCorpus,
  type LabelRow,
} from "./generate.js";
import type { Options } from "./measure-options.js";
import { gitOut } from "./product-scan.js";
import type { CorpusLanguage } from "./render.js";

const ERROR_SNIPPET_LENGTH = 160;

export interface ScoredLabel {
  readonly path: string;
  readonly bucket: CorpusBucket;
  readonly category: LabelRow["category"];
  readonly language: CorpusLanguage;
}

export interface PreparedCorpus {
  readonly corpus: GeneratedCorpus;
  readonly labels: readonly ScoredLabel[];
  readonly ossIncluded: boolean;
  readonly ossReason: string;
  readonly tracked: readonly string[];
}

interface OssLayerFiles {
  readonly files: readonly {
    readonly path: string;
    readonly sha256: string;
  }[];
}

const appendOssLabels = (
  fetched: readonly OssFetchResult[],
  labels: ScoredLabel[],
): void => {
  for (const item of fetched) {
    labels.push({
      path: item.pin.target,
      bucket: "oss",
      category: null,
      language: item.pin.language,
    });
  }
};

const writeLabelsWithOss = async (
  corpus: GeneratedCorpus,
  layer: OssLayerFiles,
  labels: readonly ScoredLabel[],
): Promise<void> => {
  const baseByPath = new Map(
    corpus.labels.map((row) => [row.path, row.sha256]),
  );
  const ossByPath = new Map(
    layer.files.map((file) => [file.path, file.sha256]),
  );
  const rows = labels.map((row) =>
    JSON.stringify({
      path: row.path,
      bucket: row.bucket,
      category: row.category,
      language: row.language,
      sha256:
        ossByPath.get(row.path) ??
        baseByPath.get(row.path) ??
        createHash("sha256").update(row.path).digest("hex"),
    }),
  );
  await writeFile(corpus.labelsPath, `${rows.join("\n")}\n`, "utf8");
};

const OSS_COMMIT_MESSAGE = "Benchmark corpus: OSS layer";

const commitOssLayer = async (repoDir: string): Promise<void> => {
  await gitOut(["add", "--all"], repoDir);
  await gitOut(["commit", "--quiet", "-m", OSS_COMMIT_MESSAGE], repoDir);
};

const tryOssLayer = async (
  corpus: GeneratedCorpus,
  labels: ScoredLabel[],
): Promise<{ readonly included: boolean; readonly reason: string }> => {
  let fetched: readonly OssFetchResult[];
  try {
    fetched = await fetchOssPins(OSS_PINS);
  } catch (error) {
    const reason = `fetch failed, synthetic only: ${String(error).slice(0, ERROR_SNIPPET_LENGTH)}`;
    process.stderr.write(`OSS layer skipped: ${reason}\n`);
    return { included: false, reason };
  }
  // Once mutation starts, failures must stop preparation: staged files and
  // labels cannot truthfully be published as a synthetic-only corpus.
  const layer = await writeOssLayer(corpus.repoDir, fetched);
  appendOssLabels(fetched, labels);
  await writeLabelsWithOss(corpus, layer, labels);
  await commitOssLayer(corpus.repoDir);
  return { included: true, reason: "fetched and verified" };
};

const byTreePath = (left: string, right: string): number =>
  left.localeCompare(right);

const listTracked = async (repoDir: string): Promise<readonly string[]> =>
  (await gitOut(["ls-tree", "-r", "--name-only", "HEAD"], repoDir))
    .split("\n")
    .filter(Boolean)
    .sort(byTreePath);

/**
 * Generate the iteration corpus, attach the OSS layer unless disabled,
 * and list the tracked files the product will scan.
 */
export const prepareCorpus = async (
  options: Options,
  iterDir: string,
  label: string,
): Promise<PreparedCorpus> => {
  process.stdout.write(
    `[${label}] generating corpus (seed=${options.seed}, count=${options.count})…\n`,
  );
  const corpus = await generateCorpus({
    outDir: join(iterDir, "corpus"),
    seed: options.seed,
    count: options.count,
  });
  const labels: ScoredLabel[] = corpus.labels.map((row) => ({
    path: row.path,
    bucket: row.bucket,
    category: row.category,
    language: row.language,
  }));
  const oss = options.withOss
    ? await tryOssLayer(corpus, labels)
    : { included: false, reason: "disabled by flag" };
  const corpusSha = await gitOut(
    ["rev-parse", "--short", "HEAD"],
    corpus.repoDir,
  );
  const tracked = await listTracked(corpus.repoDir);
  process.stdout.write(
    `[${label}] corpus ${corpusSha}: ${tracked.length} tracked files ` +
      `(oss=${oss.included})\n`,
  );
  return {
    corpus,
    labels,
    ossIncluded: oss.included,
    ossReason: oss.reason,
    tracked,
  };
};
