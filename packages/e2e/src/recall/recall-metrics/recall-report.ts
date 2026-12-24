// Deterministic renderings of a RecallReport: sorted-key JSON for
// `recall-report.json` and a markdown table per stream for stdout.

import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { FindingKind } from "@codescan/core";

import type { RecallLabel } from "../recall-corpus/recall-types.js";
import type { Counts, RecallReport, StreamMetrics } from "./recall-metrics.js";

const JSON_INDENT = 2;
const REPORT_FILE = "recall-report.json";

const compareText = (left: string, right: string): number => {
  if (left === right) return 0;
  return left < right ? -1 : 1;
};

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => compareText(left, right))
      .map(([key, child]) => [key, sortKeys(child)]),
  );
};

export const reportJson = (report: RecallReport): string =>
  `${JSON.stringify(sortKeys(report), null, JSON_INDENT)}\n`;

const cell = (value: number | null): string => (value === null ? "-" : String(value));

const row = (name: string, counts: Counts, contract: string): string =>
  `| ${name} | ${String(counts.tp)} | ${String(counts.fn)} | ${String(counts.fp)} | ${cell(counts.recall)} | ${cell(counts.precision)} | ${contract} |`;

interface TableInput {
  readonly header: string;
  readonly rows: Readonly<Record<string, Counts>>;
  readonly total: Counts;
  readonly contract: (key: string) => string;
}

const table = ({ header, rows, total, contract }: TableInput): string[] => [
  `| ${header} | TP | FN | FP | recall | precision | contract recall |`,
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...Object.entries(rows).map(([key, counts]) => row(key, counts, contract(key))),
  row("total", total, contract("")),
];

const streamSection = (name: string, metrics: StreamMetrics): string[] => {
  const contractCell = (key: string): string => {
    const found = key === "" ? metrics.contract.total : metrics.contract.byKind[key];
    return found === undefined ? "-" : cell(found.recall);
  };
  return [
    `### ${name}`,
    "",
    ...table({
      header: "kind",
      rows: metrics.byKind,
      total: metrics.total,
      contract: contractCell,
    }),
    "",
    ...table({
      header: "category",
      rows: metrics.byCategory,
      total: metrics.total,
      contract: () => "-",
    }),
    "",
    `hard-negatives hit: ${String(metrics.hardNeg.hit)}/${String(metrics.hardNeg.total)} (rate ${cell(metrics.hardNeg.rate)}); ` +
      `false positives in clean files: ${String(metrics.falsePositivesInClean)}; ` +
      `duplicates: ${String(metrics.duplicates)}; findings without span: ${String(metrics.unlocated)}`,
    "",
  ];
};

export const reportMarkdown = (report: RecallReport): string =>
  [
    `labels: ${String(report.labels.positive)} positive, ${String(report.labels.hardNeg)} hard-negative, ${String(report.labels.cleanFiles)} clean files`,
    "",
    ...Object.entries(report.streams).flatMap(([name, metrics]) => streamSection(name, metrics)),
  ].join("\n");

/** Writes `recall-report.json` into `dir` and returns its path. */
export const writeRecallReport = async (dir: string, report: RecallReport): Promise<string> => {
  const path = join(dir, REPORT_FILE);
  await writeFile(path, reportJson(report), "utf8");
  return path;
};

/** Missed positives of one kind as `caseId path:line`, sorted — location
 * only, no excerpts: lets a false negative be traced to its corpus case. */
export const missedLabelLines = (
  labels: readonly RecallLabel[],
  missed: readonly string[],
  kind: FindingKind,
): string[] => {
  const ids = new Set(missed);
  return labels
    .filter((label) => label.truth === "pos" && label.kind === kind && ids.has(label.caseId))
    .map((label) => `${label.caseId} ${label.path}:${String(label.span.startLine)}`)
    .sort(compareText);
};
