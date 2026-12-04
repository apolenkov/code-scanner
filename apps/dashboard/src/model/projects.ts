/** Client-side projects: scan summaries grouped by scanned directory.
 * Newest scan per project leads; the delta compares its finding count to
 * the previous run, the sparkline carries the recent finding counts. */

import type { ApiScanSummary } from "../api/types.js";

const SPARK_LIMIT = 12;

export interface ProjectGroup {
  readonly targetDir: string;
  readonly repoName: string;
  /** Newest run first. */
  readonly scans: readonly ApiScanSummary[];
  readonly latest: ApiScanSummary;
  /** Findings vs the previous run; null for a single scan. */
  readonly delta: number | null;
  /** Findings per run, oldest first, capped for the sparkline. */
  readonly spark: readonly number[];
}

/** Summaries grouped by scanned directory, most recent project first. */
const collectByDir = (
  scans: readonly ApiScanSummary[],
): ReadonlyMap<string, readonly ApiScanSummary[]> => {
  const byDir = new Map<string, ApiScanSummary[]>();
  for (const scan of scans) {
    const list = byDir.get(scan.targetDir);
    if (list === undefined) {
      byDir.set(scan.targetDir, [scan]);
    } else {
      list.push(scan);
    }
  }
  return byDir;
};

export const groupByProject = (
  scans: readonly ApiScanSummary[],
): readonly ProjectGroup[] => {
  const groups: ProjectGroup[] = [];
  for (const [targetDir, list] of collectByDir(scans)) {
    const ordered = [...list].sort(
      (left, right) => right.startedAt - left.startedAt,
    );
    const latest = ordered[0];
    if (latest === undefined) {
      continue;
    }
    const previous = ordered[1];
    groups.push({
      targetDir,
      repoName: latest.repoName,
      scans: ordered,
      latest,
      delta:
        previous === undefined
          ? null
          : latest.counts.findings - previous.counts.findings,
      spark: ordered
        .slice(0, SPARK_LIMIT)
        .map((entry) => entry.counts.findings)
        .reverse(),
    });
  }
  return groups.sort(
    (left, right) => right.latest.startedAt - left.latest.startedAt,
  );
};

/** Glyph plus words for a findings delta (colour stays redundant). */
export const deltaLabel = (
  delta: number | null,
): { readonly glyph: string; readonly text: string } => {
  if (delta === null) {
    return { glyph: "·", text: "first scan" };
  }
  if (delta === 0) {
    return { glyph: "＝", text: "same as previous" };
  }
  return delta > 0
    ? { glyph: "▲", text: `+${delta} vs previous` }
    : { glyph: "▼", text: `${delta} vs previous` };
};
