import type { Finding } from "@codescan/core";
import { fuseFindings, severityFor, sha256Hex } from "@codescan/core";
import type { JudgmentRecord } from "@codescan/history";

const HISTORIC_JEV_FINGERPRINT = "jev@jev-latest+adapter-contract-1";

interface JudgeInputFile {
  readonly path: string;
  readonly sha256: string;
}

/** Fingerprint for reading judgment overlays written by older releases. */
export const historicJevFingerprint = (): string => HISTORIC_JEV_FINGERPRINT;

/** Reconstructs the input digest used by historic overlay fixtures and by
 * `applyJudgmentOverlay` replaying an overlay written by an older release —
 * the tag is knip's ignore marker, not a claim about call sites.
 * @testOnly */
export const judgmentInputHash = (
  finding: Finding,
  fileShaByPath: ReadonlyMap<string, string>,
): string => {
  const paths = [...new Set(finding.paths)].sort((left, right) => left.localeCompare(right, "en"));
  const content = paths.map((path) => {
    const sha256 = fileShaByPath.get(path);
    if (sha256 === undefined) {
      throw new Error(`judge overlay: current file hash missing for ${path}`);
    }
    return [path, sha256] as const;
  });
  return sha256Hex(
    JSON.stringify([
      "code-scanner/jev-input/v1",
      finding.id,
      finding.kind,
      finding.severity,
      content,
      [...new Set(finding.detectors)].sort((left, right) => left.localeCompare(right, "en")),
      finding.span === undefined ? null : [finding.span.startLine, finding.span.endLine],
      finding.detectorVersion,
      finding.confidence,
      finding.excerpt,
    ]),
  );
};

export interface JudgmentOverlayInput {
  readonly files: readonly JudgeInputFile[];
  readonly judgments: ReadonlyMap<string, JudgmentRecord>;
  readonly expectedJudgeFp: string | undefined;
}

/** Applies only overlays whose judge and canonical pre-judge input still match. */
export const applyJudgmentOverlay = (
  findings: readonly Finding[],
  { files, judgments, expectedJudgeFp }: JudgmentOverlayInput,
): readonly Finding[] => {
  const fused = fuseFindings(findings);
  if (expectedJudgeFp === undefined) return fused;
  const fileShaByPath = new Map(files.map(({ path, sha256 }) => [path, sha256]));
  return fused.map((finding) => {
    if (finding.paths.some((path) => !fileShaByPath.has(path))) return finding;
    const judgment = judgments.get(finding.id);
    if (
      judgment?.judgeFp !== expectedJudgeFp ||
      judgment.inputHash !== judgmentInputHash(finding, fileShaByPath)
    ) {
      return finding;
    }
    return {
      ...finding,
      confidence: judgment.confidence,
      severity: severityFor(finding.kind, judgment.confidence),
    };
  });
};
