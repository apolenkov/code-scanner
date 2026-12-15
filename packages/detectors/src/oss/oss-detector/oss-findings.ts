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
  const located = paths.flatMap((path, pathIndex) =>
    (result.byFile.get(path) ?? []).map((finding) => ({
      pathIndex,
      key: findingKey(finding),
      finding,
    })),
  );
  const firstPathByKey = new Map(
    [...Map.groupBy(located, (item) => item.key).entries()].map(
      ([key, group]) => [key, group[0]?.pathIndex ?? -1] as const,
    ),
  );
  return located
    .filter((item) => firstPathByKey.get(item.key) === item.pathIndex)
    .map((item) => item.finding);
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
