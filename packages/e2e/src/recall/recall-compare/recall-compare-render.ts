// Markdown of the comparison: one table of the credential kind for every run
// (its hard-negative column counts hits of every kind, so the price of the
// extra kinds of the `oss` stream stays in view),
// one table of the other kinds (what only the `oss` stream looks for, with
// the part the contract expects from it) and the cases where the runs differ.

import { compareText } from "../recall-metrics/recall-match.js";
import type { Counts, StreamMetrics } from "../recall-metrics/recall-metrics.js";

const CREDENTIAL = "credential-secret";
const NO_DATA = "-";

export interface ComparisonRow {
  readonly label: string;
  readonly metrics: StreamMetrics;
  /** Wall time of the run in seconds; informational, not compared. */
  readonly seconds: number;
}

export interface ComparisonInput {
  readonly seed: string;
  readonly versions: Readonly<Record<string, string>>;
  readonly labels: {
    readonly positive: number;
    readonly hardNeg: number;
    readonly cleanFiles: number;
  };
  readonly rows: readonly ComparisonRow[];
  /** The `oss` stream row, measured as the `oss` stream: the contract of
   * the second table is what the corpus expects from it. */
  readonly scanner: ComparisonRow;
  /** Case ids of the positive `credential-secret` labels. */
  readonly credentialCases: readonly string[];
}

const cell = (value: number | null): string => (value === null ? NO_DATA : String(value));

const EMPTY: Counts = { tp: 0, fn: 0, fp: 0, recall: null, precision: null };

/** The table row without the wall time: the part that must repeat exactly
 * when the measurement is repeated, and that the evidence page must contain. */
export const credentialRowPrefix = ({ label, metrics }: ComparisonRow): string => {
  const counts = metrics.byKind[CREDENTIAL] ?? EMPTY;
  return `| ${label} | ${String(counts.tp)} | ${String(counts.fn)} | ${String(counts.fp)} | ${cell(counts.recall)} | ${cell(counts.precision)} | ${String(metrics.falsePositivesInClean)} | ${String(metrics.hardNeg.hit)} / ${String(metrics.hardNeg.total)} | ${String(metrics.unlocated)} |`;
};

const credentialTable = (rows: readonly ComparisonRow[]): string[] => [
  "| run | TP | FN | FP | recall | precision | FP in clean files | hard-neg hits | no line | seconds |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...rows.map((row) => `${credentialRowPrefix(row)} ${String(row.seconds)} |`),
];

const otherKindsTable = (scanner: StreamMetrics): string[] => [
  "| kind | TP | FN | FP | recall | precision | found / expected from oss |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...Object.entries(scanner.byKind)
    .filter(([kind]) => kind !== CREDENTIAL)
    .map(([kind, counts]) => {
      const contract = scanner.contract.byKind[kind];
      const expected =
        contract === undefined
          ? NO_DATA
          : `${String(contract.found)} / ${String(contract.expected)}`;
      return `| ${kind} | ${String(counts.tp)} | ${String(counts.fn)} | ${String(counts.fp)} | ${cell(counts.recall)} | ${cell(counts.precision)} | ${expected} |`;
    }),
];

const missedCredentials = (
  metrics: StreamMetrics,
  credentialCases: ReadonlySet<string>,
): ReadonlySet<string> => new Set(metrics.missed.filter((caseId) => credentialCases.has(caseId)));

const list = (ids: readonly string[]): string => (ids.length === 0 ? "none" : ids.join(", "));

const differenceLines = (input: ComparisonInput): string[] => {
  const cases = new Set(input.credentialCases);
  const scannerMissed = missedCredentials(input.scanner.metrics, cases);
  return input.rows
    .filter((row) => row !== input.scanner)
    .flatMap((row) => {
      const rowMissed = missedCredentials(row.metrics, cases);
      const onlyScanner = [...rowMissed]
        .filter((id) => !scannerMissed.has(id))
        .toSorted(compareText);
      const onlyRow = [...scannerMissed].filter((id) => !rowMissed.has(id)).toSorted(compareText);
      return [
        `- ${row.label}: found only by oss: ${list(onlyScanner)}; found only by this run: ${list(onlyRow)}`,
      ];
    });
};

export const comparisonMarkdown = (input: ComparisonInput): string =>
  [
    `corpus ${input.seed}: ${String(input.labels.positive)} positive labels, ${String(input.labels.hardNeg)} hard-negatives, ${String(input.labels.cleanFiles)} clean files`,
    `versions: ${Object.entries(input.versions)
      .map(([tool, version]) => `${tool} ${version}`)
      .join(", ")}`,
    "",
    `### Kind ${CREDENTIAL}`,
    "",
    ...credentialTable(input.rows),
    "",
    "### Other kinds (only the oss stream looks for them)",
    "",
    ...otherKindsTable(input.scanner.metrics),
    "",
    `### Cases of kind ${CREDENTIAL} where the runs differ`,
    "",
    ...differenceLines(input),
    "",
  ].join("\n");
