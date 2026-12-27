// Finding-row writes of one group emission: insert (with stream
// provenance) and supersede of a stream's earlier rows on a clean
// recheck of the same content.

import type { Finding, GroupCompleted } from "@codescan/core";
import { isFindingRuleId, parseContentResumeKey, resumeKey } from "@codescan/core";

import type { FileWriteStatements } from "./file-write-statements.js";

/** Stored excerpt on a reveal scan: metadata only, no plaintext. */
const REVEAL_EXCERPT = "…";

const OSS_SUBSET_ENGINES: Readonly<Record<string, string>> = {
  "oss:fio": "fio",
  "oss:gitleaks": "gitleaks",
};

const ruleIdsJsonFor = (ruleId: string | undefined): string | null =>
  ruleId !== undefined && isFindingRuleId(ruleId) ? JSON.stringify([ruleId]) : null;

/** A skipped path has no content hash. Its stored rows may be superseded only for this path. */
const pathScope = (group: GroupCompleted): string | null =>
  group.sha256 === "" &&
  group.scan.group.skippedReason !== undefined &&
  group.paths.length === 1 &&
  group.paths[0] === group.scan.group.canonical.path
    ? JSON.stringify(group.paths)
    : null;

/** Keys for streams this emission actually completed, scoped to content or a single skipped path. */
const checkedStreamKeys = (group: GroupCompleted, scope: string | null): readonly string[] => {
  if (scope !== null) {
    const prefix = resumeKey(group.scan.group, "");
    return group.resumeKeys.flatMap((key) => {
      const stream = key.startsWith(prefix) ? key.slice(prefix.length) : "";
      return stream.length > 0 && !stream.includes("|") ? [stream] : [];
    });
  }
  return group.resumeKeys
    .map(parseContentResumeKey)
    .flatMap((parts) => (parts?.sha256 === group.sha256 ? [parts.streamKey] : []));
};

interface SupersedeInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly streamKey: string;
  readonly scope: string | null;
}

const supersedeForStream = (
  ctx: { readonly stmts: FileWriteStatements },
  input: SupersedeInput,
): readonly string[] => {
  const base = input.streamKey.split(":")[0] ?? input.streamKey;
  const engine = OSS_SUBSET_ENGINES[input.streamKey] ?? null;
  return ctx.stmts.supersedeFindings
    .all(
      input.scanId,
      input.group.sha256,
      input.scope,
      input.scope,
      input.streamKey,
      JSON.stringify([base]),
      engine,
      engine,
    )
    .flatMap((row) => JSON.parse(String(row.paths_json)) as string[]);
};

/** Supersedes earlier rows of every stream this emission completed;
 * findings it re-emits are revived by the insert's conflict branch.
 * Returns the paths whose rows were superseded. */
export const supersedeCheckedStreams = (
  ctx: { readonly stmts: FileWriteStatements },
  scanId: string,
  group: GroupCompleted,
): ReadonlySet<string> => {
  const scope = pathScope(group);
  return new Set(
    checkedStreamKeys(group, scope).flatMap((streamKey) =>
      supersedeForStream(ctx, { scanId, group, streamKey, scope }),
    ),
  );
};

const runStreamKey = (
  ctx: { readonly stmts: FileWriteStatements },
  runId: number | undefined,
): string | null => {
  const key = runId === undefined ? undefined : ctx.stmts.runStreamKey.get(runId)?.detector_id;
  return typeof key === "string" ? key : null;
};

export interface InsertFindingsInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly reveal: boolean;
  readonly runId: number | undefined;
}

interface FindingRowInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly reveal: boolean;
  readonly streamKey: string | null;
  readonly finding: Finding;
}

const insertFindingRow = (
  ctx: { readonly stmts: FileWriteStatements },
  input: FindingRowInput,
): void => {
  const { finding } = input;
  ctx.stmts.insertFinding.run(
    input.scanId,
    finding.id,
    finding.kind,
    finding.severity,
    JSON.stringify(finding.detectors),
    JSON.stringify(finding.paths),
    input.reveal ? REVEAL_EXCERPT : finding.excerpt,
    finding.span === undefined ? null : JSON.stringify(finding.span),
    finding.confidence,
    finding.detectorVersion,
    input.group.sha256,
    finding.engines === undefined ? null : JSON.stringify(finding.engines),
    ruleIdsJsonFor(finding.ruleId),
    finding.piReviews === undefined ? null : JSON.stringify(finding.piReviews),
    input.streamKey,
  );
};

export const insertFindings = (
  ctx: { readonly stmts: FileWriteStatements },
  input: InsertFindingsInput,
): void => {
  const streamKey = runStreamKey(ctx, input.runId);
  input.group.scan.findings.forEach((finding) => {
    insertFindingRow(ctx, {
      scanId: input.scanId,
      group: input.group,
      reveal: input.reveal,
      streamKey,
      finding,
    });
  });
};
