import { describe, expect, it } from "vitest";

import type { StreamMetrics } from "../recall-metrics/recall-metrics.js";
import type { ComparisonInput, ComparisonRow } from "./recall-compare-render.js";
import { comparisonMarkdown, credentialRowPrefix } from "./recall-compare-render.js";

const DECIMALS = 10_000;

const ratio = (part: number, whole: number): number | null =>
  whole === 0 ? null : Math.round((part / whole) * DECIMALS) / DECIMALS;

const counts = (tp: number, fn: number, fp: number) => ({
  tp,
  fn,
  fp,
  recall: ratio(tp, tp + fn),
  precision: ratio(tp, tp + fp),
});

const metrics = (
  byKind: StreamMetrics["byKind"],
  overrides: Partial<StreamMetrics> = {},
): StreamMetrics => ({
  total: counts(0, 0, 0),
  byKind,
  byCategory: {},
  duplicates: 0,
  unlocated: 0,
  hardNeg: { total: 28, hit: 2, rate: 2 / 28 },
  falsePositivesInClean: 1,
  contract: { total: { expected: 0, found: 0, recall: null }, byKind: {} },
  missed: [],
  contractMissed: [],
  falsePositives: [],
  ...overrides,
});

const scannerMetrics = metrics(
  {
    "credential-secret": counts(40, 4, 1),
    "internal-domain": counts(10, 0, 0),
    "confidentiality-marker": counts(5, 1, 0),
    "personal-data": counts(0, 3, 0),
  },
  {
    missed: ["cred-a", "cred-b", "pii-x"],
    contract: {
      total: { expected: 16, found: 15, recall: ratio(15, 16) },
      byKind: {
        "internal-domain": { expected: 10, found: 10, recall: 1 },
        "confidentiality-marker": {
          expected: 6,
          found: 5,
          recall: ratio(5, 6),
        },
      },
    },
  },
);
const scanner: ComparisonRow = {
  label: "oss stream",
  metrics: scannerMetrics,
  seconds: 7,
};

const input: ComparisonInput = {
  seed: "recall-v1",
  versions: { gitleaks: "8.30.1", trufflehog: "3.100.1" },
  labels: { positive: 120, hardNeg: 28, cleanFiles: 25 },
  rows: [
    {
      label: "gitleaks defaults",
      metrics: metrics(
        { "credential-secret": counts(30, 14, 2) },
        { missed: ["cred-b", "cred-c"] },
      ),
      seconds: 0.5,
    },
    {
      label: "trufflehog",
      metrics: metrics({}, { unlocated: 3, missed: ["cred-a", "cred-b", "cred-c"] }),
      seconds: 1.25,
    },
    scanner,
  ],
  scanner,
  credentialCases: ["cred-a", "cred-b", "cred-c"],
};

const rowPrefixTest = (): void => {
  it("is the table row without the seconds", () => {
    const row = input.rows[0];
    if (row === undefined) throw new Error("no row");
    expect(credentialRowPrefix(row)).toBe(
      "| gitleaks defaults | 30 | 14 | 2 | 0.6818 | 0.9375 | 1 | 2 / 28 | 0 |",
    );
    expect(comparisonMarkdown(input)).toContain(`${credentialRowPrefix(row)} 0.5 |`);
  });
};

const text = comparisonMarkdown(input);

const corpusLineTest = (): void => {
  it("states the corpus, the seed and the tool versions", () => {
    expect(text).toContain(
      "corpus recall-v1: 120 positive labels, 28 hard-negatives, 25 clean files",
    );
    expect(text).toContain("versions: gitleaks 8.30.1, trufflehog 3.100.1");
  });
};

const credentialRowsTest = (): void => {
  it("prints one credential row per run with the same columns", () => {
    const rows = text
      .split("\n")
      .filter((line) => /^\| (gitleaks|trufflehog|oss stream) /.test(line));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe(
      "| gitleaks defaults | 30 | 14 | 2 | 0.6818 | 0.9375 | 1 | 2 / 28 | 0 | 0.5 |",
    );
    expect(new Set(rows.map((row) => row.split("|").length)).size).toBe(1);
  });
};

const zeroRowTest = (): void => {
  it("shows a run without credential findings as zeros and a dash", () => {
    expect(text).toContain("| trufflehog | 0 | 0 | 0 | - | - | 1 | 2 / 28 | 3 | 1.25 |");
  });
};

const otherKindsTest = (): void => {
  it("lists only the other kinds in the second table with the contract", () => {
    const second =
      text
        .split("### Other kinds (only the oss stream looks for them)")[1]
        ?.split("### Cases of kind")[0] ?? "";
    expect(second).toContain("| internal-domain | 10 | 0 | 0 | 1 | 1 | 10 / 10 |");
    expect(second).toContain("| confidentiality-marker | 5 | 1 | 0 | 0.8333 | 1 | 5 / 6 |");
    expect(second).toContain("| personal-data | 0 | 3 | 0 | 0 | - | - |");
    expect(second).not.toContain("credential-secret");
  });
};

const differenceTest = (): void => {
  it("names the credential cases where a run and the oss stream differ", () => {
    const third = text.split("### Cases of kind credential-secret")[1] ?? "";
    expect(third).toContain(
      "- gitleaks defaults: found only by oss: cred-c; found only by this run: cred-a",
    );
    expect(third).toContain(
      "- trufflehog: found only by oss: cred-c; found only by this run: none",
    );
    expect(third).not.toContain("pii-x");
  });
};

describe("credentialRowPrefix", () => {
  rowPrefixTest();
});

describe("comparisonMarkdown", () => {
  corpusLineTest();
  credentialRowsTest();
  zeroRowTest();
  otherKindsTest();
  differenceTest();
});
