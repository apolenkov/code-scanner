// Finding-row writes of one group emission: insert (with stream
// provenance) and supersede of a stream's earlier rows on a clean
// recheck of the same content.

import type { GroupCompleted } from "@codescan/core";
import { isFindingRuleId, parseContentResumeKey } from "@codescan/core";

import type { FileWriteStatements } from "./file-write-statements.js";

/** Stored excerpt on a reveal scan: metadata only, no plaintext. */
const REVEAL_EXCERPT = "…";

const OSS_SUBSET_ENGINES: Readonly<Record<string, string>> = {
  "oss:fio": "fio",
  "oss:gitleaks": "gitleaks",
};

const ruleIdsJsonFor = (ruleId: string | undefined): string | null =>
  ruleId !== undefined && isFindingRuleId(ruleId)
    ? JSON.stringify([ruleId])
    : null;

/** Streams this emission brought to clean-or-flagged completion on this
 * content version — the head-matched `<sha>|<streamKey>` resume keys. */
const checkedStreamKeys = (group: GroupCompleted): readonly string[] =>
  group.resumeKeys
    .map(parseContentResumeKey)
    .flatMap((parts) =>
      parts?.sha256 === group.sha256 ? [parts.streamKey] : [],
    );

/** Supersedes earlier rows of every stream this emission completed;
 * findings it re-emits are revived by the insert's conflict branch.
 * Returns the paths whose rows were superseded. */
export const supersedeCheckedStreams = (
  ctx: { readonly stmts: FileWriteStatements },
  scanId: string,
  group: GroupCompleted,
): Set<string> => {
  const paths = new Set<string>();
  for (const streamKey of checkedStreamKeys(group)) {
    const base = streamKey.split(":")[0] ?? streamKey;
    const engine = OSS_SUBSET_ENGINES[streamKey] ?? null;
    const rows = ctx.stmts.supersedeFindings.all(
      scanId,
      group.sha256,
      streamKey,
      JSON.stringify([base]),
      engine,
      engine,
    );
    for (const row of rows) {
      for (const p of JSON.parse(String(row.paths_json)) as string[]) {
        paths.add(p);
      }
    }
  }
  return paths;
};

const runStreamKey = (
  ctx: { readonly stmts: FileWriteStatements },
  runId: number | undefined,
): string | null => {
  const key =
    runId === undefined
      ? undefined
      : ctx.stmts.runStreamKey.get(runId)?.detector_id;
  return typeof key === "string" ? key : null;
};

export const insertFindings = (
  ctx: { readonly stmts: FileWriteStatements },
  scanId: string,
  group: GroupCompleted,
  reveal: boolean,
  runId: number | undefined,
): void => {
  const streamKey = runStreamKey(ctx, runId);
  for (const f of group.scan.findings) {
    ctx.stmts.insertFinding.run(
      scanId,
      f.id,
      f.kind,
      f.severity,
      JSON.stringify(f.detectors),
      JSON.stringify(f.paths),
      reveal ? REVEAL_EXCERPT : f.excerpt,
      f.span === undefined ? null : JSON.stringify(f.span),
      f.confidence,
      f.detectorVersion,
      group.sha256,
      f.engines === undefined ? null : JSON.stringify(f.engines),
      ruleIdsJsonFor(f.ruleId),
      f.piReviews === undefined ? null : JSON.stringify(f.piReviews),
      streamKey,
    );
  }
};
