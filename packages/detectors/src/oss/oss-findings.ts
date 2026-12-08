// OSS finding shaping: raw engine results (per-file gitleaks findings,
// FIO regex matches) → RawFindingInput. Excerpts stay raw — the pipeline
// normalizes and masks downstream (detector contract). Split from
// oss.detector.ts to keep the detector file within max-lines.

import type { RawFindingInput } from "@codescan/core";

import type { FioMatch } from "./fio-rules.js";
import type {
  GitleaksFileFinding,
  GitleaksRunResult,
} from "./gitleaks.adapter.js";

export type FioOutcome =
  | { readonly ok: true; readonly matches: readonly FioMatch[] }
  | { readonly ok: false; readonly failure: "timeout" | "worker" };

const toRawGitleaks = (
  finding: GitleaksFileFinding,
  version: string,
): RawFindingInput => ({
  kind: finding.kind,
  excerpt: finding.excerpt,
  span: { startLine: finding.startLine, endLine: finding.endLine },
  confidence: "high",
  detectorVersion: version,
  engine: "gitleaks",
  ...(finding.ruleId === undefined ? {} : { ruleId: finding.ruleId }),
});

const toRawFio = (match: FioMatch, version: string): RawFindingInput => ({
  kind: "person-name",
  excerpt: match.excerpt,
  span: { startLine: match.startLine, endLine: match.endLine },
  confidence: match.confidence,
  detectorVersion: version,
  engine: "fio",
});

/** Per-file finding merge; a failed engine contributes nothing. */
export const mergeFindings = (
  gitleaksResult: GitleaksRunResult,
  fioResult: FioOutcome,
  path: string,
  version: string,
): RawFindingInput[] => [
  ...(gitleaksResult.ok ? (gitleaksResult.byFile.get(path) ?? []) : []).map(
    (finding) => toRawGitleaks(finding, version),
  ),
  ...(fioResult.ok ? fioResult.matches : []).map((match) =>
    toRawFio(match, version),
  ),
];
