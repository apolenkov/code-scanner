// Reader of the CLI report directory for the live Pi recall run.

import type { FindingKind } from "@codescan/core";

import type { ObservedFinding } from "./recall-match.js";

export interface LiveReport {
  readonly exitReason: string;
  readonly findings: readonly ObservedFinding[];
  /** Files Pi really answered for (`piCoverage.checked`). */
  readonly piChecked: number;
  /** Compact one-line run facts for the evidence page. */
  readonly facts: string;
}

type Json = Readonly<Record<string, unknown>>;

const asRecord = (value: unknown, what: string): Json => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${what}: not an object`);
  }
  return value as Json;
};

const asNumber = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

const asText = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback;

const findingOf = (raw: unknown): ObservedFinding => {
  const row = asRecord(raw, "finding");
  const { paths, detectors, span, kind } = row;
  if (!Array.isArray(paths) || !Array.isArray(detectors)) {
    throw new TypeError("finding: paths/detectors are not arrays");
  }
  const where = span === undefined ? undefined : asRecord(span, "span");
  return {
    kind: asText(kind, "") as FindingKind,
    paths: paths.map(String),
    detectors: detectors.map(String),
    ...(where === undefined
      ? {}
      : {
          span: {
            startLine: asNumber(where.startLine),
            endLine: asNumber(where.endLine),
          },
        }),
  };
};

export const parseLiveReport = (findingsJson: string, summaryJson: string): LiveReport => {
  const rawFindings = asRecord(JSON.parse(findingsJson), "findings.json").findings;
  if (!Array.isArray(rawFindings)) {
    throw new TypeError("findings.json: findings is not an array");
  }
  const summary = asRecord(JSON.parse(summaryJson), "summary.json");
  const coverage = asRecord(summary.piCoverage ?? {}, "piCoverage");
  const provenance =
    summary.piProvenance === null || summary.piProvenance === undefined
      ? undefined
      : asRecord(summary.piProvenance, "piProvenance");
  const facts = [
    `model=${asText(provenance?.modelId, "none")}@${asText(provenance?.modelRevision, "none")}`,
    `detector=${asText(provenance?.detectorVersion, "none")}`,
    `eligible=${String(asNumber(coverage.eligible))}`,
    `selected=${String(asNumber(coverage.selected))}`,
    `checked=${String(asNumber(coverage.checked))}`,
    `notSelected=${String(asNumber(coverage.notSelected))}`,
    `errors=${String(asNumber(coverage.errors))}`,
  ].join(" ");
  return {
    exitReason: asText(summary.exitReason, "unknown"),
    findings: rawFindings.map(findingOf),
    piChecked: asNumber(coverage.checked),
    facts,
  };
};
