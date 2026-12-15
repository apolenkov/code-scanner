// OSS finding shaping: raw engine results (per-file gitleaks findings,
// FIO regex matches) → RawFindingInput. Excerpts stay raw — the pipeline
// normalizes and masks downstream (detector contract). Split from
// oss.detector.ts to keep the detector file within max-lines.

import type { RawFindingInput } from "@codescan/core";

import type { FioMatch } from "../fio-rules.js";
import type {
  GitleaksFileFinding,
  GitleaksRunResult,
} from "../gitleaks-tmp-sweep/gitleaks.adapter.js";

export type FioOutcome =
  | { readonly ok: true; readonly matches: readonly FioMatch[] }
  | { readonly ok: false; readonly failure: "timeout" | "worker" };

const toRawGitleaks = (finding: GitleaksFileFinding, version: string): RawFindingInput => ({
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

const findingKey = (finding: GitleaksFileFinding): string =>
  JSON.stringify([
    finding.kind,
    finding.ruleId ?? null,
    finding.startLine,
    finding.endLine,
    finding.excerpt,
  ]);

/** Gitleaks findings of every path in group order. A finding already taken
 * from an earlier path is skipped; repeats within one path stay. */
const gitleaksFindings = (
  result: GitleaksRunResult,
  paths: readonly string[],
): readonly GitleaksFileFinding[] => {
  if (!result.ok) return [];
  return paths.reduce<{
    readonly seen: ReadonlySet<string>;
    readonly collected: readonly GitleaksFileFinding[];
  }>(
    (state, path) => {
      const findings = result.byFile.get(path) ?? [];
      const keys = findings.map(findingKey);
      const kept = findings.filter((_, index) => !state.seen.has(keys[index] ?? ""));
      return {
        seen: new Set([...state.seen, ...keys]),
        collected: [...state.collected, ...kept],
      };
    },
    { seen: new Set(), collected: [] },
  ).collected;
};

export interface MergeFindingsInput {
  readonly gitleaksResult: GitleaksRunResult;
  readonly fioResult: FioOutcome;
  readonly paths: readonly string[];
  readonly version: string;
}

/** Group finding merge; a failed engine contributes nothing. */
export const mergeFindings = ({
  gitleaksResult,
  fioResult,
  paths,
  version,
}: MergeFindingsInput): RawFindingInput[] => [
  ...gitleaksFindings(gitleaksResult, paths).map((finding) => toRawGitleaks(finding, version)),
  ...(fioResult.ok ? fioResult.matches : []).map((match) => toRawFio(match, version)),
];
